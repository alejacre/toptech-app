import { internalMutation, internalQuery } from './_generated/server';
import type { MutationCtx } from './_generated/server';
import { v } from 'convex/values';
import { internal } from './_generated/api';
import type { Doc, Id } from './_generated/dataModel';
import { getPreferences, resolvePlan } from './jobSearch';
import { reminderRecipient } from './lib/reminderRecipient';
import { isEnded } from './lib/jobApplicationStatus';
import { FOLLOW_UP_AFTER_DAYS, followUpDue } from './lib/jobApplicationPending';
import { DAY_MS, HOUR_MS } from './lib/time';
import { normalizeEmail } from './lib/utils';
import { FOLLOW_UP_PAGE_SIZE, FOLLOW_UP_STATUSES, followUpPageValidator } from './lib/followUpScan';
import { weekStartOf } from './lib/weeklyPlan';
import { UNSUBSCRIBE_TOKEN_TTL_MS } from './lib/unsubscribeTokens';

/**
 * Who gets which job-search email. Read side of the reminder actions in
 * sendJobSearchEmails.ts; the send gate (flag + allowlist) is applied there.
 * A user is never emailed when they unsubscribed from these reminders or from
 * the newsletter, when the address is suppressed (Resend reported it as
 * bouncing, suppressed or marked as spam: the subscriber's
 * `deliverySuppressedAt` or the account's sticky `remindersSuppressedReason`,
 * lib/reminderRecipient.ts), or has no verified, non-anonymous email.
 */

const BATCH = 200;
const ACTIVE_WINDOW_MS = 30 * DAY_MS;
const FOLLOW_UP_AFTER_MS = FOLLOW_UP_AFTER_DAYS * DAY_MS;

export { reminderRecipient, type Recipient } from './lib/reminderRecipient';

// Every row in the index range is active and resolves a full plan, so pages stay small.
const WEEKLY_PAGE_SIZE = 25;

/**
 * Monday plan: users active in the last 30 days who have not had this week's
 * email. One page of active preference rows per call (`by_lastSeenAt`), so
 * inactive users are never read and each query stays small.
 */
export const weeklyPlanCandidates = internalQuery({
  args: { now: v.number(), cursor: v.optional(v.union(v.string(), v.null())) },
  handler: async (ctx, { now, cursor = null }) => {
    const weekStart = weekStartOf(now);
    const page = await ctx.db
      .query('jobSearchPreferences')
      .withIndex('by_lastSeenAt', (q) => q.gte('lastSeenAt', now - ACTIVE_WINDOW_MS))
      .paginate({ cursor, numItems: WEEKLY_PAGE_SIZE });
    const due = page.page.filter((p) => p.lastWeeklyEmailFor !== weekStart);
    const out = [];
    for (const pref of due) {
      const recipient = await reminderRecipient(ctx, pref.userId);
      if (!recipient) continue;
      const { plan } = await resolvePlan(ctx, pref.userId, now);
      out.push({
        ...recipient,
        weekStart,
        // No weekly plan sent yet: this one says why it arrives (renderWeeklyPlanEmail `first`).
        first: pref.lastWeeklyEmailFor === undefined,
        week: plan.week,
        streak: plan.streak,
        goals: plan.goals.map((goal) => ({ type: goal.type, target: goal.target })),
      });
    }
    return { candidates: out, continueCursor: page.continueCursor, isDone: page.isDone };
  },
});

/**
 * The follow-up email goes out when the app asks for a follow-up
 * (`followUpDue`: waiting on the company, FOLLOW_UP_AFTER_DAYS since the last
 * contact, nothing planned, no interview ahead), once per application ever.
 * Only for a follow-up that came due in the last FOLLOW_UP_AFTER_DAYS (room
 * for missed daily runs), so an old backlog is never emailed.
 */
export function followUpEmailDue(job: Doc<'jobApplications'>, now: number): boolean {
  // The email says "you applied N days ago": no sent date, no email.
  if (job.followUpRemindedAt !== undefined || job.appliedAt === undefined) return false;
  const due = followUpDue(job, now);
  return due !== null && due.dueAt >= now - FOLLOW_UP_AFTER_MS;
}

/**
 * One page of the follow-up scan: applications of one awaiting status sent
 * at least FOLLOW_UP_AFTER_DAYS ago, most recently sent first, and the ones
 * `followUpEmailDue` picks. `next` is the page to read after it (the next
 * status once one runs out), null at the end. The action walks the pages, so
 * rows already nudged or never due cannot hide older ones that are due.
 * `.lte` alone also matches rows with no `appliedAt` (missing values sort
 * first in the index, so last in this descending scan); `followUpEmailDue`
 * drops those.
 */
export const followUpCandidates = internalQuery({
  args: { now: v.number(), page: v.optional(followUpPageValidator) },
  handler: async (ctx, { now, page = { status: FOLLOW_UP_STATUSES[0], cursor: null } }) => {
    const result = await ctx.db
      .query('jobApplications')
      .withIndex('by_status_appliedAt', (q) => q.eq('status', page.status).lte('appliedAt', now - FOLLOW_UP_AFTER_MS))
      .order('desc')
      .paginate({ cursor: page.cursor, numItems: FOLLOW_UP_PAGE_SIZE });
    const candidates = [];
    for (const job of result.page) {
      if (!followUpEmailDue(job, now)) continue;
      const recipient = await reminderRecipient(ctx, job.userId);
      if (!recipient) continue;
      candidates.push({
        ...recipient,
        jobId: job._id,
        company: job.company,
        role: job.role,
        days: Math.floor((now - job.appliedAt!) / DAY_MS),
      });
    }
    const nextStatus = FOLLOW_UP_STATUSES[FOLLOW_UP_STATUSES.indexOf(page.status) + 1];
    const next = !result.isDone
      ? { status: page.status, cursor: result.continueCursor }
      : nextStatus
        ? { status: nextStatus, cursor: null }
        : null;
    return { candidates, next };
  },
});

/** Interviews in the next 48 h not yet reminded for that date. */
export const interviewCandidates = internalQuery({
  args: { now: v.number() },
  handler: async (ctx, { now }) => {
    const jobs = await ctx.db
      .query('jobApplications')
      .withIndex('by_interviewAt', (q) => q.gt('interviewAt', now).lte('interviewAt', now + 2 * DAY_MS))
      .take(BATCH * 5);
    const out = [];
    for (const job of jobs) {
      if (out.length >= BATCH) break;
      if (job.interviewRemindedFor === job.interviewAt || isEnded(job.status)) continue;
      const recipient = await reminderRecipient(ctx, job.userId);
      if (!recipient) continue;
      out.push({ ...recipient, jobId: job._id, company: job.company, role: job.role, interviewAt: job.interviewAt! });
    }
    return out;
  },
});

/**
 * Next actions due from the start of today to 36 h ahead, not reminded yet
 * for that due date (daily run). A date-only deadline is that day's
 * midnight, already past at the morning run, hence the day of slack.
 */
export const deadlineCandidates = internalQuery({
  args: { now: v.number() },
  handler: async (ctx, { now }) => {
    const jobs = await ctx.db
      .query('jobApplications')
      .withIndex('by_nextActionDueAt', (q) =>
        q.gte('nextActionDueAt', now - 24 * HOUR_MS).lte('nextActionDueAt', now + 36 * HOUR_MS),
      )
      .take(BATCH * 5);
    const out = [];
    for (const job of jobs) {
      if (out.length >= BATCH) break;
      if (isEnded(job.status) || job.nextActionRemindedFor === job.nextActionDueAt) continue;
      const recipient = await reminderRecipient(ctx, job.userId);
      if (!recipient) continue;
      out.push({
        ...recipient,
        jobId: job._id,
        company: job.company,
        role: job.role,
        action: job.nextAction ?? '',
        dueAt: job.nextActionDueAt!,
      });
    }
    return out;
  },
});

/** Interviews that ended 2 to 26 h ago, not thanked-reminded yet (hourly run). */
export const thankYouCandidates = internalQuery({
  args: { now: v.number() },
  handler: async (ctx, { now }) => {
    const jobs = await ctx.db
      .query('jobApplications')
      .withIndex('by_interviewAt', (q) =>
        q.gte('interviewAt', now - 26 * HOUR_MS).lte('interviewAt', now - 2 * HOUR_MS),
      )
      .take(BATCH * 5);
    const out = [];
    for (const job of jobs) {
      if (out.length >= BATCH) break;
      if (isEnded(job.status) || job.thankYouRemindedFor === job.interviewAt) continue;
      const recipient = await reminderRecipient(ctx, job.userId);
      if (!recipient) continue;
      out.push({
        ...recipient,
        jobId: job._id,
        company: job.company,
        role: job.role,
        contactName: job.contact?.name ?? '',
        interviewAt: job.interviewAt!,
      });
    }
    return out;
  },
});

/**
 * `interviewAt` is the next interview only as of the last write of the dates.
 * Once it has passed (and its thank-you window is over), move it to the next
 * recorded interview so the 48 h and thank-you reminders see later ones too.
 * Rows with no later date stay in the window for 30 days, so the window is
 * walked page by page (each page schedules the next) instead of only its
 * oldest rows. Returns how many rows this page moved.
 */
export const advancePastInterviews = internalMutation({
  args: { now: v.number(), cursor: v.optional(v.union(v.string(), v.null())) },
  returns: v.number(),
  handler: async (ctx, { now, cursor }) => {
    const page = await ctx.db
      .query('jobApplications')
      .withIndex('by_interviewAt', (q) =>
        q.gte('interviewAt', now - 30 * DAY_MS).lte('interviewAt', now - 26 * HOUR_MS),
      )
      .paginate({ cursor: cursor ?? null, numItems: BATCH });
    let moved = 0;
    for (const job of page.page) {
      const next = (job.interviewDates ?? []).filter((d) => d > job.interviewAt!).sort((a, b) => a - b)[0];
      if (next === undefined) continue;
      await ctx.db.patch(job._id, { interviewAt: next });
      moved++;
    }
    if (!page.isDone) {
      await ctx.scheduler.runAfter(0, internal.jobSearchReminders.advancePastInterviews, {
        now,
        cursor: page.continueCursor,
      });
    }
    return moved;
  },
});

/** One unsubscribe token per reminder email; its row is also that email's delivery (Resend's id is recorded by the mark mutations, `recordDelivery`). */
export const createReminderToken = internalMutation({
  args: { email: v.string(), userId: v.optional(v.id('users')) },
  returns: v.object({ token: v.string(), tokenId: v.id('newsletterUnsubscribeTokens') }),
  handler: async (ctx, { email, userId }) => {
    const token = crypto.randomUUID();
    const now = Date.now();
    const tokenId = await ctx.db.insert('newsletterUnsubscribeTokens', {
      email: normalizeEmail(email),
      token,
      createdAt: now,
      expiresAt: now + UNSUBSCRIBE_TOKEN_TTL_MS,
      used: false,
      scope: 'jobSearch',
      ...(userId ? { userId } : {}),
    });
    return { token, tokenId };
  },
});

/** Resend accepted the reminder: its token row and email id, recorded with the mark in one transaction. */
const deliveryValidator = v.object({ tokenId: v.id('newsletterUnsubscribeTokens'), resendMessageId: v.string() });

/**
 * Keep Resend's email id on the reminder's token row, so the webhook joins
 * that email's bounces and complaints to the account. Runs inside each mark
 * mutation: the email is never marked without its id, nor the other way round.
 */
async function recordDelivery(
  ctx: MutationCtx,
  delivery: { tokenId: Id<'newsletterUnsubscribeTokens'>; resendMessageId: string } | undefined,
): Promise<void> {
  if (!delivery) return;
  const row = await ctx.db.get(delivery.tokenId);
  // The webhook may have joined it by its tags first: the id is then already there.
  if (row?.scope === 'jobSearch' && row.resendMessageId === undefined) {
    await ctx.db.patch(delivery.tokenId, { resendMessageId: delivery.resendMessageId });
  }
}

export const markWeeklySent = internalMutation({
  args: { delivery: v.optional(deliveryValidator), userId: v.id('users'), weekStart: v.number() },
  returns: v.null(),
  handler: async (ctx, { delivery, userId, weekStart }) => {
    await recordDelivery(ctx, delivery);
    const prefs = await getPreferences(ctx, userId);
    if (prefs) await ctx.db.patch(prefs._id, { lastWeeklyEmailFor: weekStart });
    return null;
  },
});

export const markFollowUpReminded = internalMutation({
  args: { delivery: v.optional(deliveryValidator), jobId: v.id('jobApplications'), at: v.number() },
  returns: v.null(),
  handler: async (ctx, { delivery, jobId, at }) => {
    await recordDelivery(ctx, delivery);
    // Bookkeeping, not an edit: `updatedAt` stays the user's last change.
    if (await ctx.db.get(jobId)) await ctx.db.patch(jobId, { followUpRemindedAt: at });
    return null;
  },
});

export const markInterviewReminded = internalMutation({
  args: { delivery: v.optional(deliveryValidator), jobId: v.id('jobApplications'), interviewAt: v.number() },
  returns: v.null(),
  handler: async (ctx, { delivery, jobId, interviewAt }) => {
    await recordDelivery(ctx, delivery);
    if (await ctx.db.get(jobId)) await ctx.db.patch(jobId, { interviewRemindedFor: interviewAt });
    return null;
  },
});

export const markDeadlineReminded = internalMutation({
  args: { delivery: v.optional(deliveryValidator), jobId: v.id('jobApplications'), dueAt: v.number() },
  returns: v.null(),
  handler: async (ctx, { delivery, jobId, dueAt }) => {
    await recordDelivery(ctx, delivery);
    if (await ctx.db.get(jobId)) await ctx.db.patch(jobId, { nextActionRemindedFor: dueAt });
    return null;
  },
});

export const markThankYouReminded = internalMutation({
  args: { delivery: v.optional(deliveryValidator), jobId: v.id('jobApplications'), interviewAt: v.number() },
  returns: v.null(),
  handler: async (ctx, { delivery, jobId, interviewAt }) => {
    await recordDelivery(ctx, delivery);
    if (await ctx.db.get(jobId)) await ctx.db.patch(jobId, { thankYouRemindedFor: interviewAt });
    return null;
  },
});
