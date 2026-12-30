// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { api, internal } from '../../../convex/_generated/api';
import type { Id } from '../../../convex/_generated/dataModel';
import { RESUME_EXTRACTS_PER_DAY } from '../../../convex/lib/billingHelpers';
import { VOICE_CONNECT_TIMEOUT_MS } from '../../../convex/lib/voiceQuota';
import { withFreePreview } from '../../../src/lib/billing/free-preview';
import { makeConvexTest, type ConvexTestHarness } from '../_convex-test-setup';

/**
 * The free plan (2026-10-30): one-off lifetime allowances, partial CV Roast and
 * Brand Boost results cut on the server, 3 minutes of voice interview in all,
 * and a CV extraction that does not spend a Mi CV assist. Paid plans keep
 * their full results.
 */

const BRIDGE_SECRET = 'free-plan-test-bridge';
const DAY_MS = 24 * 60 * 60 * 1000;

const roast = {
  atsScore: { score: 61, keywordsFound: ['SQL'], keywordsMissing: [], formatIssues: [] },
  overallScore: 49,
  percentile: 'bottom',
  sixSecondVerdict: 'Verdict',
  sections: [
    { name: 'Perfil', score: 4, verdict: 'Generic', current: 'Old', rewrite: 'REWRITE-SECTION-1' },
    { name: 'Experiencia', score: 5, verdict: 'No numbers', current: 'Old', rewrite: 'REWRITE-SECTION-2' },
  ],
  hardTruths: ['Truth'],
  quickWins: [
    { title: 'QW1', action: 'A1', before: 'B1', after: 'REWRITE-QW-1', impact: 'critical' },
    { title: 'QW2', action: 'A2', before: 'B2', after: 'REWRITE-QW-2', impact: 'high' },
  ],
  recruiterPerspective: 'Perspective',
};

const linkedin = {
  overallScore: 58,
  sevenSecondVerdict: 'LOCKED-VERDICT',
  subscores: { firstImpression: 50, recruiterAppeal: 60, keywordOptimization: 40 },
  sections: [{ name: 'Titular', score: 5, goods: ['g'], issues: ['LOCKED-ISSUE'], suggestions: ['s'] }],
  keywordAnalysis: { found: ['SQL'], missing: ['LOCKED-KEYWORD'], tip: 'Tip' },
  quickWins: [
    { action: 'P1', time: '5 min', impact: 'high' },
    { action: 'P2', time: '5 min', impact: 'high' },
    { action: 'P3', time: '5 min', impact: 'high' },
    { action: 'LOCKED-P4', time: '5 min', impact: 'low' },
  ],
  rewrites: { headlines: [{ text: 'LOCKED-HEADLINE' }], about: 'LOCKED-ABOUT', experience: [] },
};

type T = ConvexTestHarness;

async function seedUser(t: T, email = 'free@test.com'): Promise<Id<'users'>> {
  return await t.run((ctx) => ctx.db.insert('users', { email }));
}

async function grantPro(t: T, userId: Id<'users'>, expiresAt = Date.now() + 80 * DAY_MS) {
  const now = Date.now();
  await t.run((ctx) =>
    ctx.db.insert('billingSubscriptions', {
      userId,
      planCode: 'pro_3m_150',
      status: 'active',
      expiresAt,
      createdAt: now - 10 * DAY_MS,
      updatedAt: now,
    }),
  );
}

function createJob(t: T, userId: Id<'users'>, type: 'cvRoast' | 'linkedin', text = 'first') {
  return t.withIdentity({ subject: userId }).mutation(api.aiJobs.create, {
    bridgeSecret: BRIDGE_SECRET,
    type,
    systemPrompt: 'system',
    userMessage: JSON.stringify([{ type: 'text', text }]),
    toolDefinition: '{"name":"submit"}',
    toolChoiceType: 'tool',
    model: 'gpt-5-mini',
    maxTokens: 100,
    temperature: 0,
    persistContext:
      type === 'cvRoast'
        ? { feature: 'cvRoast', cvContent: 'Synthetic CV', brutalityLevel: 'brutal', locale: 'es' }
        : { feature: 'linkedin', hasImages: false, locale: 'es' },
  });
}

async function runToCompletion(t: T, jobId: Id<'aiJobs'>, result: Record<string, unknown>) {
  await t.run((ctx) => ctx.db.patch(jobId, { status: 'processing' }));
  await t.mutation(internal.aiJobs.completeJob, { jobId, result, modelUsed: 'gpt-6-luna' });
}

beforeEach(() => {
  process.env.STRIPE_WEBHOOK_BRIDGE_SECRET = BRIDGE_SECRET;
});
afterEach(() => {
  delete process.env.STRIPE_WEBHOOK_BRIDGE_SECRET;
  vi.useRealTimers();
});

describe('free CV Roast: full score, three rewrites, the rest never stored', () => {
  it('cuts the result on the server for a free account', async () => {
    const t = makeConvexTest();
    const userId = await seedUser(t);
    const jobId = await createJob(t, userId, 'cvRoast');
    await runToCompletion(t, jobId, roast);

    const row = (await t.run((ctx) => ctx.db.query('cvRoasts').collect()))[0];
    expect(row.analysis.overallScore).toBe(49);
    expect(row.analysis.sections.map((s) => s.verdict)).toEqual(['Generic', 'No numbers']);
    expect(row.freePreview).toEqual({ lockedCount: 1, lockedQuickWins: [], lockedSections: [1] });

    // Neither the job result the browser and the MCP read nor the row holds the locked rewrite.
    const status = await t.withIdentity({ subject: userId }).query(api.aiJobs.getStatus, { jobId });
    expect(JSON.stringify(status?.result)).not.toContain('REWRITE-SECTION-2');
    expect(status?.result).toMatchObject({ freePreview: { lockedCount: 1 } });
    const byId = await t.withIdentity({ subject: userId }).query(api.cvRoasts.getById, { id: row._id });
    expect(JSON.stringify(byId)).not.toContain('REWRITE-SECTION-2');
    expect(JSON.stringify(byId)).toContain('REWRITE-SECTION-1');
  });

  it('keeps the whole roast for a paying account', async () => {
    const t = makeConvexTest();
    const userId = await seedUser(t);
    await grantPro(t, userId);
    const jobId = await createJob(t, userId, 'cvRoast');
    await runToCompletion(t, jobId, roast);

    const row = (await t.run((ctx) => ctx.db.query('cvRoasts').collect()))[0];
    expect(row.analysis.sections[1].rewrite).toBe('REWRITE-SECTION-2');
    expect(row.freePreview).toBeUndefined();
  });

  it('keeps the whole roast for a whitelisted account', async () => {
    const t = makeConvexTest();
    const userId = await seedUser(t, 'vip@test.com');
    await t.run((ctx) => ctx.db.insert('whitelistedEmails', { email: 'vip@test.com', addedAt: Date.now() }));
    const jobId = await createJob(t, userId, 'cvRoast');
    await runToCompletion(t, jobId, roast);

    const row = (await t.run((ctx) => ctx.db.query('cvRoasts').collect()))[0];
    expect(row.freePreview).toBeUndefined();
    expect(row.analysis.sections[1].rewrite).toBe('REWRITE-SECTION-2');
  });

  it('gives full results when an admin grants the tool', async () => {
    const t = makeConvexTest();
    const userId = await seedUser(t);
    await t.run((ctx) =>
      ctx.db.insert('userLimits', { userId, cvRoastLimit: 5, isBlocked: false, updatedAt: Date.now() }),
    );
    await runToCompletion(t, await createJob(t, userId, 'cvRoast'), roast);
    const row = (await t.run((ctx) => ctx.db.query('cvRoasts').collect()))[0];
    expect(row.freePreview).toBeUndefined();
    expect(row.analysis.sections[1].rewrite).toBe('REWRITE-SECTION-2');
  });

  it('still allows one roast per account in its lifetime', async () => {
    const t = makeConvexTest();
    const userId = await seedUser(t);
    await runToCompletion(t, await createJob(t, userId, 'cvRoast'), roast);
    await expect(createJob(t, userId, 'cvRoast', 'second')).rejects.toThrow();
  });
});

describe('free Brand Boost: one use, score and top three priorities', () => {
  it('lets a free account run it once and stores only the preview', async () => {
    const t = makeConvexTest();
    const userId = await seedUser(t);
    const jobId = await createJob(t, userId, 'linkedin');
    await runToCompletion(t, jobId, linkedin);

    const row = (await t.run((ctx) => ctx.db.query('linkedinReviews').collect()))[0];
    expect(row.analysis.overallScore).toBe(58);
    expect(row.analysis.subscores).toEqual(linkedin.subscores);
    expect(row.analysis.quickWins.map((q) => q.action)).toEqual(['P1', 'P2', 'P3']);
    expect(row.freePreview).toEqual({ lockedCount: 1 });
    const status = await t.withIdentity({ subject: userId }).query(api.aiJobs.getStatus, { jobId });
    const stored = JSON.stringify([row, status?.result]);
    for (const hidden of ['LOCKED-VERDICT', 'LOCKED-ISSUE', 'LOCKED-KEYWORD', 'LOCKED-P4', 'LOCKED-HEADLINE']) {
      expect(stored).not.toContain(hidden);
    }

    await expect(createJob(t, userId, 'linkedin', 'second')).rejects.toThrow();
  });

  it('counts a review from an earlier paid plan against the free use', async () => {
    const t = makeConvexTest();
    const userId = await seedUser(t);
    await grantPro(t, userId, Date.now() - DAY_MS);
    await t.run((ctx) =>
      ctx.db.insert('linkedinReviews', {
        userId,
        profileData: { hasPhoto: false, hasBanner: false },
        analysis: {
          overallScore: 70,
          sevenSecondVerdict: 'Old',
          subscores: { firstImpression: 1, recruiterAppeal: 1, keywordOptimization: 1 },
          sections: [],
          keywordAnalysis: { found: [], missing: [], tip: '' },
          headlineSuggestions: [],
          quickWins: [],
        },
        createdAt: Date.now() - 30 * DAY_MS,
      }),
    );
    await expect(createJob(t, userId, 'linkedin')).rejects.toThrow();
  });

  it('stores only the preview when the review comes from the MCP or the assistant', async () => {
    const t = makeConvexTest();
    const userId = await seedUser(t);
    expect(await t.query(internal.aiJobs.isFreePreviewUser, { userId, feature: 'linkedin' })).toBe(true);
    // Only the preview job types are accepted: the gate is the caller's, checked once.
    await expect(
      t.query(internal.aiJobs.isFreePreviewUser, { userId, feature: 'salary' as 'linkedin' }),
    ).rejects.toThrow();
    await t.withIdentity({ subject: userId }).mutation(internal.linkedinReviews.saveForUser, {
      profileData: { hasPhoto: false, hasBanner: false },
      analysis: {
        overallScore: 58,
        sevenSecondVerdict: 'LOCKED-VERDICT',
        subscores: linkedin.subscores,
        sections: linkedin.sections,
        keywordAnalysis: linkedin.keywordAnalysis,
        headlineSuggestions: ['LOCKED-HEADLINE'],
        quickWins: linkedin.quickWins,
      },
    });
    const row = (await t.run((ctx) => ctx.db.query('linkedinReviews').collect()))[0];
    expect(row.freePreview).toEqual({ lockedCount: 1 });
    expect(JSON.stringify(row)).not.toMatch(/LOCKED-/);
  });

  it('keeps the real locked count when the MCP saves a review runSync already cut', async () => {
    const t = makeConvexTest();
    const userId = await seedUser(t);
    const sevenPriorities = {
      ...linkedin,
      headlineSuggestions: [],
      quickWins: Array.from({ length: 7 }, (_, i) => ({ action: `P${i + 1}`, time: '5 min', impact: 'high' })),
    };
    // What aiJob.runSync hands the MCP route: the preview plus its count.
    const { freePreview, ...analysis } = withFreePreview('linkedin', sevenPriorities) as Record<string, unknown> & {
      freePreview: { lockedCount: number };
    };
    expect(freePreview).toEqual({ lockedCount: 4 });
    await t.withIdentity({ subject: userId }).mutation(internal.linkedinReviews.saveForUser, {
      profileData: { hasPhoto: false, hasBanner: false },
      analysis: analysis as never,
      freePreview,
    });
    const row = (await t.run((ctx) => ctx.db.query('linkedinReviews').collect()))[0];
    expect(row.freePreview).toEqual({ lockedCount: 4 });
    expect(row.analysis.quickWins).toHaveLength(3);
  });

  it('keeps a review runSync cut as a preview when the plan changed before the save', async () => {
    const t = makeConvexTest();
    const userId = await seedUser(t);
    await grantPro(t, userId);
    await t.withIdentity({ subject: userId }).mutation(internal.linkedinReviews.saveForUser, {
      profileData: { hasPhoto: false, hasBanner: false },
      analysis: {
        overallScore: 58,
        sevenSecondVerdict: '',
        subscores: linkedin.subscores,
        sections: [],
        keywordAnalysis: { found: [], missing: [], tip: '' },
        headlineSuggestions: [],
        quickWins: linkedin.quickWins.slice(0, 3),
      },
      freePreview: { lockedCount: 1 },
    });
    const row = (await t.run((ctx) => ctx.db.query('linkedinReviews').collect()))[0];
    expect(row.freePreview).toEqual({ lockedCount: 1 });
  });

  it('shows no finite counters to an allowlisted account, which the server does not cap', async () => {
    const t = makeConvexTest();
    const userId = await seedUser(t, 'vip@test.com');
    await t.run((ctx) => ctx.db.insert('whitelistedEmails', { email: 'vip@test.com', addedAt: Date.now() }));
    const entitlements = await t.withIdentity({ subject: userId }).query(api.billing.getMyEntitlements, {});
    expect(entitlements.remainingByFeature).toMatchObject({ cvRoast: null, linkedin: null, mockInterview: null });
  });

  it('keeps the full review for a paying account', async () => {
    const t = makeConvexTest();
    const userId = await seedUser(t);
    await grantPro(t, userId);
    await runToCompletion(t, await createJob(t, userId, 'linkedin'), linkedin);
    const row = (await t.run((ctx) => ctx.db.query('linkedinReviews').collect()))[0];
    expect(row.freePreview).toBeUndefined();
    expect(row.analysis.sevenSecondVerdict).toBe('LOCKED-VERDICT');
    expect(row.analysis.quickWins).toHaveLength(4);
  });
});

describe('free voice interview: 3 minutes in all, over as many calls as it takes', () => {
  const reserveArgs = {
    bridgeSecret: BRIDGE_SECRET,
    company: 'amazon',
    role: 'Product Manager',
    interviewType: 'mixed' as const,
    durationMinutes: 15 as const,
    language: 'es' as const,
  };

  /** Reserve + attach, as the session route does; `connect` sends the browser's first heartbeat. */
  async function startCall(t: T, userId: Id<'users'>, callId: string, { connect = true } = {}) {
    const asUser = t.withIdentity({ subject: userId });
    const reservation = await asUser.mutation(api.voiceInterviews.reserve, reserveArgs);
    await asUser.mutation(api.voiceInterviews.attachCall, {
      bridgeSecret: BRIDGE_SECRET,
      sessionId: reservation.sessionId,
      callId,
    });
    if (connect) await asUser.mutation(api.voiceInterviews.heartbeat, { sessionId: reservation.sessionId });
    return { asUser, ...reservation };
  }

  async function talk(t: T, userId: Id<'users'>, callId: string, seconds: number) {
    const call = await startCall(t, userId, callId);
    vi.advanceTimersByTime(seconds * 1000);
    await call.asUser.mutation(api.voiceInterviews.end, { sessionId: call.sessionId, reason: 'user', transcript: [] });
    return call;
  }

  function insertSettledCall(t: T, userId: Id<'users'>, fields: { usedSeconds: number; reservedSeconds: number }) {
    return t.run((ctx) =>
      ctx.db.insert('voiceInterviewSessions', {
        userId,
        status: 'ended',
        endReason: 'user',
        company: 'amazon',
        role: 'PM',
        interviewType: 'mixed',
        durationMinutes: 10,
        language: 'es',
        metered: true,
        createdAt: Date.now() - 5 * DAY_MS,
        ...fields,
      }),
    );
  }

  beforeEach(() => {
    vi.useFakeTimers();
    process.env.OPENAI_API_KEY = 'test-key';
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response(null, { status: 200 })),
    );
  });
  afterEach(() => {
    delete process.env.OPENAI_API_KEY;
    vi.unstubAllGlobals();
  });

  it('reserves the whole 3 minutes for the first call: 2 of interview and 1 to close', async () => {
    const t = makeConvexTest();
    const userId = await seedUser(t);
    const asUser = t.withIdentity({ subject: userId });
    expect(await asUser.query(api.voiceInterviews.getMyQuota, {})).toMatchObject({
      trial: true,
      limitSeconds: 180,
      remainingSeconds: 180,
    });
    const reservation = await asUser.mutation(api.voiceInterviews.reserve, reserveArgs);
    expect(reservation).toMatchObject({ reservedSeconds: 180, plannedSeconds: 120 });
  });

  it('adds up several short calls and caps the next one at what is left', async () => {
    const t = makeConvexTest();
    const userId = await seedUser(t);
    await talk(t, userId, 'rtc_short_first_12345', 40);
    const second = await talk(t, userId, 'rtc_short_second_1234', 40);
    expect(await second.asUser.query(api.voiceInterviews.getMyQuota, {})).toMatchObject({
      usedSeconds: 80,
      remainingSeconds: 100,
    });
    expect((await second.asUser.query(api.billing.getMyEntitlements, {})).remainingByFeature.mockInterview).toBe(1);

    const third = await startCall(t, userId, 'rtc_short_third_12345');
    expect(third).toMatchObject({ reservedSeconds: 100, plannedSeconds: 40 });
    // The browser keeps talking (and beating); the server hangs up when the budget runs out.
    for (let elapsed = 0; elapsed < 100; elapsed += 20) {
      vi.advanceTimersByTime(20_000);
      await t.finishInProgressScheduledFunctions();
      if ((await t.run((ctx) => ctx.db.get(third.sessionId)))?.status !== 'live') break;
      await third.asUser.mutation(api.voiceInterviews.heartbeat, { sessionId: third.sessionId });
    }
    expect(await t.run((ctx) => ctx.db.get(third.sessionId))).toMatchObject({
      status: 'ended',
      endReason: 'limit',
      usedSeconds: 100,
    });
    expect(await third.asUser.query(api.voiceInterviews.getMyQuota, {})).toMatchObject({
      usedSeconds: 180,
      remainingSeconds: 0,
    });
  });

  it('refuses a call once too little of the 3 minutes is left', async () => {
    const t = makeConvexTest();
    const userId = await seedUser(t);
    const { asUser } = await talk(t, userId, 'rtc_long_first_123456', 100);
    expect(await asUser.query(api.voiceInterviews.getMyQuota, {})).toMatchObject({ remainingSeconds: 80 });
    await expect(asUser.mutation(api.voiceInterviews.reserve, reserveArgs)).rejects.toThrow(/NO_MINUTES/);
    // The counters agree: too little to start a call shows as none left.
    expect((await asUser.query(api.billing.getMyEntitlements, {})).remainingByFeature.mockInterview).toBe(0);
  });

  it('charges nothing for a call that could not be minted', async () => {
    const t = makeConvexTest();
    const userId = await seedUser(t);
    const asUser = t.withIdentity({ subject: userId });
    const { sessionId } = await asUser.mutation(api.voiceInterviews.reserve, reserveArgs);
    await asUser.mutation(api.voiceInterviews.failReservation, { bridgeSecret: BRIDGE_SECRET, sessionId });
    expect(await asUser.query(api.voiceInterviews.getMyQuota, {})).toMatchObject({ remainingSeconds: 180 });
  });

  it('charges a call that never connected only its few real seconds', async () => {
    const t = makeConvexTest();
    const userId = await seedUser(t);
    // The browser gives up on a call whose audio never came up.
    const failed = await startCall(t, userId, 'rtc_never_first_12345', { connect: false });
    vi.advanceTimersByTime(3_000);
    await failed.asUser.mutation(api.voiceInterviews.end, {
      sessionId: failed.sessionId,
      reason: 'error',
      transcript: [],
    });
    expect(await failed.asUser.query(api.voiceInterviews.getMyQuota, {})).toMatchObject({
      usedSeconds: 3,
      remainingSeconds: 177,
    });

    // A tab closed while connecting: the server hangs up once no first heartbeat came.
    const abandoned = await startCall(t, userId, 'rtc_never_second_1234', { connect: false });
    vi.advanceTimersByTime(VOICE_CONNECT_TIMEOUT_MS);
    await t.finishInProgressScheduledFunctions();
    expect(await t.run((ctx) => ctx.db.get(abandoned.sessionId))).toMatchObject({
      status: 'ended',
      endReason: 'stale',
      usedSeconds: VOICE_CONNECT_TIMEOUT_MS / 1000,
    });
    expect(await abandoned.asUser.query(api.voiceInterviews.getMyQuota, {})).toMatchObject({
      remainingSeconds: 180 - 3 - VOICE_CONNECT_TIMEOUT_MS / 1000,
    });
  });

  it('keeps billing a call whose browser withholds its heartbeats', async () => {
    const t = makeConvexTest();
    const userId = await seedUser(t);
    const { asUser, sessionId } = await startCall(t, userId, 'rtc_silent_client_123', { connect: false });
    vi.advanceTimersByTime(10_000);
    await asUser.mutation(api.voiceInterviews.end, { sessionId, reason: 'error', transcript: [] });
    expect(await asUser.query(api.voiceInterviews.getMyQuota, {})).toMatchObject({ usedSeconds: 10 });
  });

  it('charges a connected call its seconds whatever reason the browser gives', async () => {
    const t = makeConvexTest();
    const userId = await seedUser(t);
    const { asUser, sessionId } = await startCall(t, userId, 'rtc_connected_123456');
    vi.advanceTimersByTime(30_000);
    await asUser.mutation(api.voiceInterviews.end, { sessionId, reason: 'error', transcript: [] });
    expect(await asUser.query(api.voiceInterviews.getMyQuota, {})).toMatchObject({
      usedSeconds: 30,
      remainingSeconds: 150,
    });
  });

  it('counts the seconds of calls made under the old one-call rule', async () => {
    const t = makeConvexTest();
    const userId = await seedUser(t);
    // A short trial call from before: under the old rule it spent the trial.
    await insertSettledCall(t, userId, { usedSeconds: 40, reservedSeconds: 180 });
    const asUser = t.withIdentity({ subject: userId });
    expect(await asUser.query(api.voiceInterviews.getMyQuota, {})).toMatchObject({
      usedSeconds: 40,
      remainingSeconds: 140,
    });
    await expect(asUser.mutation(api.voiceInterviews.reserve, reserveArgs)).resolves.toMatchObject({
      reservedSeconds: 140,
    });
  });

  it('keeps an account that used its full old trial out', async () => {
    const t = makeConvexTest();
    const userId = await seedUser(t);
    await insertSettledCall(t, userId, { usedSeconds: 180, reservedSeconds: 180 });
    const asUser = t.withIdentity({ subject: userId });
    expect(await asUser.query(api.voiceInterviews.getMyQuota, {})).toMatchObject({ remainingSeconds: 0 });
    await expect(asUser.mutation(api.voiceInterviews.reserve, reserveArgs)).rejects.toThrow(/NO_MINUTES/);
  });

  it('leaves paid plans on their minutes, not the trial', async () => {
    const t = makeConvexTest();
    const userId = await seedUser(t);
    await grantPro(t, userId);
    const first = await talk(t, userId, 'rtc_paid_first_123456', 20);
    expect(await first.asUser.query(api.voiceInterviews.getMyQuota, {})).toMatchObject({
      trial: false,
      remainingSeconds: 120 * 60 - 20,
    });
    await expect(startCall(t, userId, 'rtc_paid_second_12345')).resolves.toMatchObject({
      reservedSeconds: 15 * 60 + 120,
    });
  });

  it('measures an admin minute override in minutes, not as the trial', async () => {
    const t = makeConvexTest();
    const userId = await seedUser(t);
    await t.run((ctx) =>
      ctx.db.insert('userLimits', { userId, mockInterviewLimit: 30, isBlocked: false, updatedAt: Date.now() }),
    );
    const { asUser } = await talk(t, userId, 'rtc_override_1234567', 20);
    expect(await asUser.query(api.voiceInterviews.getMyQuota, {})).toMatchObject({
      trial: false,
      remainingSeconds: 30 * 60 - 20,
    });
  });
});

describe('Mi CV: extracting the CV does not spend an assist', () => {
  function extract(t: T, userId: Id<'users'>, text: string) {
    return t.withIdentity({ subject: userId }).mutation(api.aiJobs.create, {
      bridgeSecret: BRIDGE_SECRET,
      type: 'resumeExtract',
      systemPrompt: 'system',
      userMessage: JSON.stringify([{ type: 'text', text }]),
      toolDefinition: '{"name":"submit_resume"}',
      toolChoiceType: 'tool',
      model: 'gpt-5-mini',
      maxTokens: 100,
      temperature: 0,
      resumeContext: { target: 'document', kind: 'extract' },
    });
  }

  async function seedAssists(t: T, userId: Id<'users'>, kind: 'extract' | 'improve', count: number) {
    await t.run(async (ctx) => {
      for (let i = 0; i < count; i++) {
        await ctx.db.insert('resumeAssists', { userId, target: 'summary', kind, createdAt: Date.now() - DAY_MS });
      }
    });
  }

  it('leaves the three assists intact after an extraction', async () => {
    const t = makeConvexTest();
    const userId = await seedUser(t);
    const jobId = await extract(t, userId, 'cv one');
    await t.run((ctx) => ctx.db.patch(jobId, { status: 'processing' }));
    await t.mutation(internal.aiJobs.completeJob, {
      jobId,
      result: { title: 'CV' },
      modelUsed: 'gpt-6-luna',
    });
    const entitlements = await t.withIdentity({ subject: userId }).query(api.billing.getMyEntitlements, {});
    expect(entitlements.remainingByFeature.resumeBuilder).toBe(3);
  });

  it('gives back the assist an earlier extraction spent', async () => {
    const t = makeConvexTest();
    const userId = await seedUser(t);
    await seedAssists(t, userId, 'extract', 1);
    await seedAssists(t, userId, 'improve', 1);
    const entitlements = await t.withIdentity({ subject: userId }).query(api.billing.getMyEntitlements, {});
    expect(entitlements.remainingByFeature.resumeBuilder).toBe(2);
  });

  it('still extracts once the three assists are spent', async () => {
    const t = makeConvexTest();
    const userId = await seedUser(t);
    await seedAssists(t, userId, 'improve', 3);
    await expect(extract(t, userId, 'cv')).resolves.toBeDefined();
  });

  it('caps extractions per day so they stay cheap', async () => {
    const t = makeConvexTest();
    const userId = await seedUser(t);
    await t.run(async (ctx) => {
      for (let i = 0; i < RESUME_EXTRACTS_PER_DAY; i++) {
        await ctx.db.insert('resumeAssists', { userId, target: 'document', kind: 'extract', createdAt: Date.now() });
      }
    });
    await expect(extract(t, userId, 'one too many')).rejects.toThrow(/AI_USAGE_CEILING/);
  });
});
