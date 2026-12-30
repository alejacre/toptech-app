import { ConvexError, v } from 'convex/values';
import { internalAction, internalMutation, mutation, query, type MutationCtx } from './_generated/server';
import { internal } from './_generated/api';
import type { Doc, Id } from './_generated/dataModel';
import { getAuthUserId } from './auth';
import { requireAuthenticatedUser } from './lib/authHelpers';
import { requireBridgeSecret } from './lib/bridgeAuth';
import { addSettledSeconds } from './lib/voiceChargedSeconds';
import { recordModelCallSpend } from './lib/aiSpend';
import { ENDED_STATUSES } from './lib/jobApplicationStatus';
import { requireOwnedJobApplication } from './lib/ownership';
import { hasAnalysableAnswers, TRANSCRIPT_CHARS_PER_SECOND } from './lib/voiceAnalysis';
import {
  plannedSecondsFor,
  reservationSeconds,
  resolveVoiceQuota,
  settledSeconds,
  VOICE_CONNECT_TIMEOUT_MS,
  VOICE_HEARTBEAT_TIMEOUT_MS,
  VOICE_SESSIONS_PER_HOUR,
} from './lib/voiceQuota';
import {
  normalizeTranscript,
  VOICE_MAX_COACH_TIPS,
  voiceEndReasonValidator,
  voiceInterviewLanguageValidator,
  voiceInterviewLengthValidator,
  voiceInterviewTypeValidator,
  voiceTranscriptTurnValidator,
  voiceCvSourceValidator,
  voiceUsageValidator,
  type VoiceErrorCode,
} from './lib/voiceInterviewValidators';
import { VOICE_COACH_MODEL } from '../src/lib/constants/ai-models';
import { hasJobDescription } from './lib/jobApplicationDetails';

/**
 * Voice mock interview calls. Lifecycle:
 *
 * 1. `reserve` (Next.js route, bridge-gated, as the user): checks minutes and
 *    the hourly rate limit, closes any call the user still has open, and books
 *    the seconds before anything is minted.
 * 2. The route mints the WebRTC call with OpenAI, then `attachCall` stores the
 *    call id and schedules `enforceLimit` at the reservation: the server hangs
 *    the call up there whatever the browser does.
 * 3. The browser sends `heartbeat` as soon as the call is up and then every
 *    20 s; the first one records `connectedAt`. `checkConnected` hangs up a
 *    call that never sent one within 15 s, and `checkLiveness` a call whose
 *    browser went quiet for a minute.
 * 4. `end` (browser) settles the real seconds (server clock, mint to hang-up),
 *    saves the transcript and hangs the call up at once, so a client cannot
 *    report an end and keep talking.
 */

/** A transcript may still arrive this long after the server ended the call (limit, watchdog). */
const LATE_TRANSCRIPT_WINDOW_MS = 30 * 60 * 1000;
const LIVENESS_CHECK_EVERY_MS = 30 * 1000;
const HOUR_MS = 60 * 60 * 1000;

function voiceError(code: VoiceErrorCode): ConvexError<{ code: string }> {
  return new ConvexError({ code });
}

/** A CV the interviewer may read must be the caller's own. */
async function requireOwnedCvSource(
  ctx: MutationCtx,
  userId: Id<'users'>,
  source: Doc<'voiceInterviewSessions'>['cvSource'],
): Promise<void> {
  if (!source || source.kind === 'none') return;
  const row = await ctx.db.get(source.id);
  if (!row || row.userId !== userId) throw voiceError('NOT_FOUND');
}

async function getOwnedSession(
  ctx: MutationCtx,
  userId: Id<'users'>,
  sessionId: Id<'voiceInterviewSessions'>,
): Promise<Doc<'voiceInterviewSessions'>> {
  const session = await ctx.db.get(sessionId);
  if (!session || session.userId !== userId) throw voiceError('NOT_FOUND');
  return session;
}

/** Settle a live call and hang it up now. Idempotent: only a live call changes. */
async function settleLiveCall(
  ctx: MutationCtx,
  session: Doc<'voiceInterviewSessions'>,
  reason: Doc<'voiceInterviewSessions'>['endReason'],
  now: number,
): Promise<number> {
  if (session.status !== 'live') return session.usedSeconds ?? 0;
  const usedSeconds = settledSeconds(session, now);
  // The only write that ends a call, so the only one that adds to the lifetime counter.
  await ctx.db.patch(session._id, {
    status: 'ended',
    endedAt: now,
    endReason: reason,
    usedSeconds,
    countedInChargedSeconds: true,
  });
  await addSettledSeconds(ctx, session.userId, usedSeconds);
  if (session.callId) await ctx.scheduler.runAfter(0, internal.voiceInterviews.hangup, { callId: session.callId });
  return usedSeconds;
}

export const getMyQuota = query({
  args: {},
  handler: async (ctx) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) return null;
    const quota = await resolveVoiceQuota(ctx.db, userId);
    return {
      unlimited: quota.unlimited,
      limitSeconds: quota.limitSeconds,
      usedSeconds: quota.usedSeconds,
      remainingSeconds: quota.remainingSeconds,
      window: quota.window,
      trial: quota.trial,
    };
  },
});

export const getSession = query({
  args: { sessionId: v.id('voiceInterviewSessions') },
  handler: async (ctx, { sessionId }) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) return null;
    const session = await ctx.db.get(sessionId);
    if (!session || session.userId !== userId) return null;
    return {
      _id: session._id,
      status: session.status,
      company: session.company,
      companyName: session.companyName,
      role: session.role,
      seniority: session.seniority,
      interviewType: session.interviewType,
      durationMinutes: session.durationMinutes,
      language: session.language,
      transcript: session.transcript,
      usedSeconds: session.usedSeconds,
      endReason: session.endReason,
      mockInterviewId: session.mockInterviewId,
      analysisJobId: session.analysisJobId,
      jobApplicationId: session.jobApplicationId,
      cvSource: session.cvSource,
      liveFeedback: session.liveFeedback ?? false,
      coachTips: session.coachTips,
      /** Coach calls already billed on this call; the route's pre-check reads it. */
      coachTipsUsed: session.coachUsage?.tips ?? 0,
    };
  },
});

const PENDING_ANALYSIS_WINDOW_MS = 24 * 60 * 60 * 1000;

/**
 * The caller's latest finished call of the last day that has answers but no
 * report yet (the tab closed or navigated away before the analysis started),
 * so the page can offer to prepare it.
 */
export const getMyPendingAnalysis = query({
  args: {},
  handler: async (ctx) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) return null;
    const since = Date.now() - PENDING_ANALYSIS_WINDOW_MS;
    const recent = await ctx.db
      .query('voiceInterviewSessions')
      .withIndex('by_user_created', (q) => q.eq('userId', userId).gte('createdAt', since))
      .order('desc')
      .take(5);
    const session = recent.find((row) => row.status === 'ended');
    if (!session || session.mockInterviewId || !hasAnalysableAnswers(session)) return null;
    if (session.analysisJobId) {
      const job = await ctx.db.get(session.analysisJobId);
      // A running job is followed by the page that started it; a completed one has its report.
      if (job && job.status !== 'failed') return null;
    }
    return {
      sessionId: session._id,
      company: session.company,
      companyName: session.companyName,
      role: session.role,
      endedAt: session.endedAt ?? session.createdAt,
      analysisJobId: session.analysisJobId,
    };
  },
});

/** Step 1 (route only): book the seconds before a call is minted. */
export const reserve = mutation({
  args: {
    bridgeSecret: v.optional(v.string()),
    company: v.string(),
    companyName: v.optional(v.string()),
    role: v.string(),
    seniority: v.optional(v.string()),
    interviewType: voiceInterviewTypeValidator,
    durationMinutes: voiceInterviewLengthValidator,
    language: voiceInterviewLanguageValidator,
    jobApplicationId: v.optional(v.id('jobApplications')),
    cvSource: v.optional(voiceCvSourceValidator),
    liveFeedback: v.optional(v.boolean()),
  },
  handler: async (ctx, args) => {
    requireBridgeSecret(args.bridgeSecret);
    const userId = await requireAuthenticatedUser(ctx);
    await requireOwnedJobApplication(ctx, userId, args.jobApplicationId);
    await requireOwnedCvSource(ctx, userId, args.cvSource);
    const now = Date.now();

    const recent = await ctx.db
      .query('voiceInterviewSessions')
      .withIndex('by_user_created', (q) => q.eq('userId', userId).gte('createdAt', now - HOUR_MS))
      .take(VOICE_SESSIONS_PER_HOUR);
    if (recent.length >= VOICE_SESSIONS_PER_HOUR) throw voiceError('RATE_LIMITED');

    // One call at a time: a new call (reload, second tab) closes the old one,
    // settling its seconds before the quota is read.
    for (const status of ['reserved', 'live'] as const) {
      const open = await ctx.db
        .query('voiceInterviewSessions')
        .withIndex('by_user_status', (q) => q.eq('userId', userId).eq('status', status))
        .collect();
      for (const session of open) {
        if (status === 'reserved') await ctx.db.patch(session._id, { status: 'failed', endedAt: now });
        else await settleLiveCall(ctx, session, 'replaced', now);
      }
    }

    const quota = await resolveVoiceQuota(ctx.db, userId, now);
    if (quota.blocked) throw voiceError('BLOCKED');
    const reservedSeconds = reservationSeconds(quota.remainingSeconds, args.durationMinutes);
    if (reservedSeconds === 0) throw voiceError('NO_MINUTES');

    const { bridgeSecret: _secret, ...fields } = args;
    const sessionId = await ctx.db.insert('voiceInterviewSessions', {
      userId,
      status: 'reserved',
      ...fields,
      metered: !quota.unlimited,
      reservedSeconds,
      createdAt: now,
    });
    return {
      sessionId,
      reservedSeconds,
      plannedSeconds: plannedSecondsFor(reservedSeconds, args.durationMinutes),
    };
  },
});

/** Step 2 (route only): the call exists; start the clock and arm the server hang-up. */
export const attachCall = mutation({
  args: { bridgeSecret: v.optional(v.string()), sessionId: v.id('voiceInterviewSessions'), callId: v.string() },
  handler: async (ctx, { bridgeSecret, sessionId, callId }) => {
    requireBridgeSecret(bridgeSecret);
    const userId = await requireAuthenticatedUser(ctx);
    const session = await getOwnedSession(ctx, userId, sessionId);
    if (!/^rtc_[A-Za-z0-9_]{6,120}$/.test(callId)) throw voiceError('INVALID_STATE');
    const now = Date.now();
    if (session.status !== 'reserved') {
      // Replaced by a newer call while this one was being minted: drop it.
      await ctx.scheduler.runAfter(0, internal.voiceInterviews.hangup, { callId });
      throw voiceError('INVALID_STATE');
    }
    const hangupAt = now + session.reservedSeconds * 1000;
    await ctx.db.patch(sessionId, { status: 'live', callId, startedAt: now, lastHeartbeatAt: now, hangupAt });
    await ctx.scheduler.runAt(hangupAt, internal.voiceInterviews.enforceLimit, { sessionId });
    await ctx.scheduler.runAfter(VOICE_CONNECT_TIMEOUT_MS, internal.voiceInterviews.checkConnected, { sessionId });
    await ctx.scheduler.runAfter(VOICE_HEARTBEAT_TIMEOUT_MS, internal.voiceInterviews.checkLiveness, { sessionId });
  },
});

/** Step 2, failure (route only): minting failed; release the reservation. */
export const failReservation = mutation({
  args: { bridgeSecret: v.optional(v.string()), sessionId: v.id('voiceInterviewSessions') },
  handler: async (ctx, { bridgeSecret, sessionId }) => {
    requireBridgeSecret(bridgeSecret);
    const userId = await requireAuthenticatedUser(ctx);
    const session = await getOwnedSession(ctx, userId, sessionId);
    if (session.status === 'reserved') await ctx.db.patch(sessionId, { status: 'failed', endedAt: Date.now() });
  },
});

export const heartbeat = mutation({
  args: { sessionId: v.id('voiceInterviewSessions') },
  handler: async (ctx, { sessionId }) => {
    const userId = await requireAuthenticatedUser(ctx);
    const session = await getOwnedSession(ctx, userId, sessionId);
    if (session.status !== 'live') return { live: false };
    const now = Date.now();
    await ctx.db.patch(sessionId, {
      lastHeartbeatAt: now,
      ...(session.connectedAt === undefined && { connectedAt: now }),
    });
    return { live: true };
  },
});

/** Step 4 (browser): settle, save the transcript, hang up. */
export const end = mutation({
  args: {
    sessionId: v.id('voiceInterviewSessions'),
    reason: voiceEndReasonValidator,
    transcript: v.array(voiceTranscriptTurnValidator),
    textFallbackUsed: v.optional(v.boolean()),
    usage: v.optional(voiceUsageValidator),
  },
  handler: async (ctx, args) => {
    const userId = await requireAuthenticatedUser(ctx);
    const session = await getOwnedSession(ctx, userId, args.sessionId);
    const now = Date.now();
    // The browser can only claim its own ending; server-side reasons are set by the server.
    const reason = args.reason === 'user' || args.reason === 'interviewer' ? args.reason : 'error';

    if (session.status === 'reserved') {
      await ctx.db.patch(session._id, { status: 'failed', endedAt: now });
      return { usedSeconds: 0 };
    }
    const usedSeconds = await settleLiveCall(ctx, session, reason, now);

    const canStoreTranscript =
      session.status === 'live' ||
      (session.status === 'ended' && !session.transcript && now - (session.endedAt ?? 0) < LATE_TRANSCRIPT_WINDOW_MS);
    if (canStoreTranscript) {
      await ctx.db.patch(session._id, {
        transcript: normalizeTranscript(args.transcript, usedSeconds * TRANSCRIPT_CHARS_PER_SECOND),
        ...(args.textFallbackUsed && { textFallbackUsed: true }),
        ...(args.usage && { usage: args.usage }),
      });
    }
    return { usedSeconds };
  },
});

/** Armed by attachCall at the reservation: the hard stop. */
export const enforceLimit = internalMutation({
  args: { sessionId: v.id('voiceInterviewSessions') },
  handler: async (ctx, { sessionId }) => {
    const session = await ctx.db.get(sessionId);
    if (!session || session.status !== 'live') return;
    await settleLiveCall(ctx, session, 'limit', Date.now());
  },
});

/** Hang up a minted call whose browser never confirmed it came up (a closed tab), so it costs only those seconds. */
export const checkConnected = internalMutation({
  args: { sessionId: v.id('voiceInterviewSessions') },
  handler: async (ctx, { sessionId }) => {
    const session = await ctx.db.get(sessionId);
    if (!session || session.status !== 'live' || session.connectedAt !== undefined) return;
    await settleLiveCall(ctx, session, 'stale', Date.now());
  },
});

/** Watchdog: hang up a call whose browser stopped sending heartbeats. */
export const checkLiveness = internalMutation({
  args: { sessionId: v.id('voiceInterviewSessions') },
  handler: async (ctx, { sessionId }) => {
    const session = await ctx.db.get(sessionId);
    if (!session || session.status !== 'live') return;
    const now = Date.now();
    if (now - (session.lastHeartbeatAt ?? session.startedAt ?? now) > VOICE_HEARTBEAT_TIMEOUT_MS) {
      // The call stayed open until this hang-up, so this is what it used.
      await settleLiveCall(ctx, session, 'stale', now);
      return;
    }
    await ctx.scheduler.runAfter(LIVENESS_CHECK_EVERY_MS, internal.voiceInterviews.checkLiveness, { sessionId });
  },
});

const HANGUP_MAX_ATTEMPTS = 5;
const HANGUP_FIRST_RETRY_MS = 5_000;

/**
 * Ends the OpenAI call. Safe to repeat: an already-closed call is a no-op. A
 * failed attempt (network error or a non-404 error status) is retried at 5 s,
 * 15 s, 45 s and 135 s, so a transient OpenAI error cannot leave a call
 * running past the user's minutes.
 */
export const hangup = internalAction({
  args: { callId: v.string(), attempt: v.optional(v.number()) },
  handler: async (ctx, { callId, attempt = 1 }) => {
    const apiKey = process.env.OPENAI_API_KEY;
    if (!apiKey) {
      console.error('[voiceInterviews] OPENAI_API_KEY missing; cannot hang up');
      return;
    }
    let failure: string | null = null;
    try {
      const response = await fetch(`https://api.openai.com/v1/realtime/calls/${encodeURIComponent(callId)}/hangup`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${apiKey}` },
      });
      if (!response.ok && response.status !== 404) failure = `HTTP ${response.status}`;
    } catch (error) {
      failure = error instanceof Error ? error.message : 'network error';
    }
    if (!failure) return;
    if (attempt >= HANGUP_MAX_ATTEMPTS) {
      console.error('[voiceInterviews] hangup gave up', { attempt, failure });
      return;
    }
    console.warn('[voiceInterviews] hangup failed, retrying', { attempt, failure });
    await ctx.scheduler.runAfter(HANGUP_FIRST_RETRY_MS * 3 ** (attempt - 1), internal.voiceInterviews.hangup, {
      callId,
      attempt: attempt + 1,
    });
  },
});

const MAX_TIP_CHARS = 1200;
/** A tip streamed while the call ended still belongs to it. */
const COACH_LATE_WINDOW_MS = 2 * 60 * 1000;
const CONTEXT_LIST_LIMIT = 20;

/** True when a tip may be stored on this call now: live feedback on, live or just ended. */
function acceptsCoachTip(session: Doc<'voiceInterviewSessions'>, now: number): boolean {
  if (!session.liveFeedback) return false;
  if (session.status === 'live') return true;
  return session.status === 'ended' && now - (session.endedAt ?? 0) < COACH_LATE_WINDOW_MS;
}

/**
 * Route only (bridge): take one coach slot before calling OpenAI. The check and
 * the count are one transaction, so parallel requests cannot pass the 40-call
 * ceiling. 'limit' and 'off' take nothing.
 */
export const reserveCoachTip = mutation({
  args: { bridgeSecret: v.optional(v.string()), sessionId: v.id('voiceInterviewSessions') },
  returns: v.union(v.literal('reserved'), v.literal('limit'), v.literal('off')),
  handler: async (ctx, { bridgeSecret, sessionId }) => {
    requireBridgeSecret(bridgeSecret);
    const userId = await requireAuthenticatedUser(ctx);
    const session = await getOwnedSession(ctx, userId, sessionId);
    if (!acceptsCoachTip(session, Date.now())) return 'off';
    const usage = session.coachUsage ?? { inputTokens: 0, outputTokens: 0, tips: 0 };
    // Every coach call is billed, also one that replaces the tip of a turn, so the
    // ceiling counts calls (`coachUsage.tips`), not stored tips.
    if (usage.tips >= VOICE_MAX_COACH_TIPS) return 'limit';
    await ctx.db.patch(session._id, { coachUsage: { ...usage, tips: usage.tips + 1 } });
    return 'reserved';
  },
});

/** Route only (bridge): give back a slot whose OpenAI call failed before it was billed. */
export const releaseCoachTip = mutation({
  args: { bridgeSecret: v.optional(v.string()), sessionId: v.id('voiceInterviewSessions') },
  returns: v.null(),
  handler: async (ctx, { bridgeSecret, sessionId }) => {
    requireBridgeSecret(bridgeSecret);
    const userId = await requireAuthenticatedUser(ctx);
    const session = await getOwnedSession(ctx, userId, sessionId);
    const usage = session.coachUsage;
    if (usage && usage.tips > 0) await ctx.db.patch(session._id, { coachUsage: { ...usage, tips: usage.tips - 1 } });
    return null;
  },
});

/**
 * Route only (bridge): the coach finished streaming one tip whose call
 * `reserveCoachTip` already counted. The tokens always reach the call's usage
 * and the spend ledger; the tip is stored only when the caller says it reserved
 * the call (`reserved: true`) and the call still accepts one.
 */
export const recordCoachTip = mutation({
  args: {
    bridgeSecret: v.optional(v.string()),
    sessionId: v.id('voiceInterviewSessions'),
    turnIndex: v.number(),
    question: v.string(),
    text: v.string(),
    inputTokens: v.number(),
    outputTokens: v.number(),
    reserved: v.optional(v.boolean()),
  },
  handler: async (ctx, args) => {
    requireBridgeSecret(args.bridgeSecret);
    const userId = await requireAuthenticatedUser(ctx);
    const session = await getOwnedSession(ctx, userId, args.sessionId);
    // Only a call `reserveCoachTip` counted may store a tip, so skipping the
    // reservation cannot get past the tip ceiling.
    const accepts = args.reserved === true && acceptsCoachTip(session, Date.now());
    const text = args.text.trim().slice(0, MAX_TIP_CHARS);
    const usage = session.coachUsage ?? { inputTokens: 0, outputTokens: 0, tips: 0 };
    const coachUsage = {
      inputTokens: usage.inputTokens + Math.max(0, args.inputTokens),
      outputTokens: usage.outputTokens + Math.max(0, args.outputTokens),
      tips: usage.tips,
    };
    // Priced on the coach's model, never a caller value. An empty answer, or a
    // call that no longer takes tips, was still billed.
    await recordModelCallSpend(ctx, userId, {
      model: VOICE_COACH_MODEL,
      inputTokens: args.inputTokens,
      outputTokens: args.outputTokens,
    });
    if (!text || !accepts) {
      await ctx.db.patch(session._id, { coachUsage });
      return;
    }
    await ctx.db.patch(session._id, {
      coachTips: [
        ...(session.coachTips ?? []).filter((tip) => tip.turnIndex !== args.turnIndex),
        { turnIndex: Math.max(0, Math.floor(args.turnIndex)), question: args.question.trim().slice(0, 300), text },
      ],
      coachUsage,
    });
  },
});

/**
 * What the setup screen offers the interviewer to read: the caller's
 * candidaturas (newest first, closed ones left out) and CVs (Mi CV documents
 * and CV Roast sources), with the defaults the call would use.
 */
export const getInterviewContext = query({
  args: { jobApplicationId: v.optional(v.id('jobApplications')) },
  handler: async (ctx, { jobApplicationId }) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) return null;
    const [jobs, documents, roasts] = await Promise.all([
      ctx.db
        .query('jobApplications')
        .withIndex('by_userId_updatedAt', (q) => q.eq('userId', userId))
        .order('desc')
        .take(CONTEXT_LIST_LIMIT * 2),
      ctx.db
        .query('resumeDocuments')
        .withIndex('by_user_created', (q) => q.eq('userId', userId))
        .order('desc')
        .take(CONTEXT_LIST_LIMIT),
      ctx.db
        .query('cvRoasts')
        .withIndex('by_user_created', (q) => q.eq('userId', userId))
        .order('desc')
        .take(5),
    ]);
    const applications = jobs
      .filter((job) => !ENDED_STATUSES.has(job.status) || job._id === jobApplicationId)
      .slice(0, CONTEXT_LIST_LIMIT)
      .map((job) => ({
        id: job._id,
        company: job.company,
        role: job.role,
        status: job.status,
        updatedAt: job.updatedAt,
        hasDescription: hasJobDescription(job),
      }));
    const cvOptions = [
      ...documents.map((doc) => ({
        kind: 'resume' as const,
        id: doc._id as string,
        title: doc.title,
        updatedAt: doc.updatedAt,
        tailoredFor: doc.jobApplicationId,
        topLevel: !doc.parentDocumentId,
      })),
      ...roasts
        .filter((roast) => roast.cvContent.trim())
        .map((roast) => ({
          kind: 'roast' as const,
          id: roast._id as string,
          title: roast.title ?? roast.targetRole ?? 'CV',
          updatedAt: roast.createdAt,
          tailoredFor: undefined,
          topLevel: true,
        })),
    ];
    const selected = jobApplicationId ?? applications[0]?.id ?? null;
    const preferred =
      (selected && cvOptions.find((cv) => cv.kind === 'resume' && cv.tailoredFor === selected)) ||
      cvOptions.find((cv) => cv.kind === 'resume' && cv.topLevel) ||
      cvOptions.find((cv) => cv.kind === 'resume') ||
      cvOptions.find((cv) => cv.kind === 'roast');
    return {
      applications,
      defaultApplicationId: applications[0]?.id ?? null,
      cvOptions: cvOptions.map(({ topLevel: _topLevel, ...cv }) => cv),
      defaultCv: preferred ? { kind: preferred.kind, id: preferred.id } : null,
    };
  },
});
