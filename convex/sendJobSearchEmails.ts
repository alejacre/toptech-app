'use node';

import { internalAction } from './_generated/server';
import type { ActionCtx } from './_generated/server';
import { internal } from './_generated/api';
import { v } from 'convex/values';
import type { FunctionReturnType } from 'convex/server';
import {
  appUrl,
  JOB_SEARCH_FROM_EMAIL,
  JOB_SEARCH_STREAM_TAG,
  resendApiKey,
  unsubscribeLinks,
  type UnsubscribeLinks,
} from './lib/email/env';
import type { Id } from './_generated/dataModel';
import { sendEmail } from './lib/email/resend';
import { FOLLOW_UP_DAILY_CAP, MAX_FOLLOW_UP_PAGES, followUpPageValidator } from './lib/followUpScan';
import { canSendJobSearchEmail, jobSearchEmailsEnabled } from './lib/jobSearchEmailGate';
import {
  renderDeadlineEmail,
  renderFollowUpEmail,
  renderInterviewReminderEmail,
  renderThankYouEmail,
  renderWeeklyPlanEmail,
  type RenderedEmail,
} from './lib/jobSearchEmailTemplates';

/**
 * Scheduled job-search emails (crons.ts). Every send goes through `canSendJobSearchEmail`: nothing leaves while
 * JOB_SEARCH_EMAILS_ENABLED is not `true`, and JOB_SEARCH_EMAILS_ALLOWLIST
 * limits recipients when set. `dryRun` counts without sending or marking.
 * Logs carry counts and fixed codes only (delivery status and code, exception
 * name), never provider or error text, addresses or career data.
 * An email Resend did not confirm counts as failed and stays unmarked, so the
 * next run tries it again. The idempotency key only dedupes within Resend's
 * 24 h window, so a retry on the next daily run can send it a second time
 * (also when the send went out but marking it failed).
 *
 * Each send is tied to its unsubscribe token (`newsletterUnsubscribeTokens`,
 * scope `jobSearch`): the token row keeps Resend's email id, and the email
 * carries the tags `stream=job_search` and `token_id`, so the Resend webhook
 * joins its bounces and complaints to the account (lib/deliveryEvents.ts),
 * even when an event arrives before the id is recorded. The id is recorded in
 * the same mutation that marks the email sent, so one never lands without the other.
 */

interface RunResult {
  enabled: boolean;
  dryRun: boolean;
  candidates: number;
  allowed: number;
  sent: number;
  failed: number;
}

/** One batch's email per candidate: what to send, and how to record that it went out. */
interface BatchEmail<T> {
  render: (candidate: T, unsubscribe: UnsubscribeLinks) => { rendered: RenderedEmail; idempotencyKey: string };
  /** Marks the candidate sent and records the delivery (`delivery`) in the same mutation. */
  mark: (candidate: T, delivery: Delivery) => Promise<unknown>;
}

interface Delivery {
  tokenId: Id<'newsletterUnsubscribeTokens'>;
  resendMessageId: string;
}

interface ReminderToken {
  links: UnsubscribeLinks;
  tokenId: Id<'newsletterUnsubscribeTokens'>;
}

async function sendOne(email: string, rendered: RenderedEmail, token: ReminderToken, idempotencyKey: string) {
  const unsubscribe = token.links;
  return sendEmail({
    apiKey: resendApiKey(),
    message: {
      from: JOB_SEARCH_FROM_EMAIL,
      to: email,
      subject: rendered.subject,
      html: rendered.html,
      text: rendered.text,
      headers: {
        'List-Unsubscribe': `<${unsubscribe.oneClick}>`,
        'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click',
      },
      tags: [
        { name: 'stream', value: JOB_SEARCH_STREAM_TAG },
        { name: 'token_id', value: token.tokenId },
      ],
    },
    idempotencyKey,
  });
}

async function reminderTokenFor(ctx: ActionCtx, email: string, userId: Id<'users'>): Promise<ReminderToken> {
  const { token, tokenId } = await ctx.runMutation(internal.jobSearchReminders.createReminderToken, {
    email,
    userId,
  });
  return { links: unsubscribeLinks(appUrl(), token), tokenId };
}

async function runBatch<T extends { email: string; userId: Id<'users'> }>(
  ctx: ActionCtx,
  label: string,
  candidates: T[],
  dryRun: boolean,
  { render, mark }: BatchEmail<T>,
): Promise<RunResult> {
  const enabled = jobSearchEmailsEnabled();
  const allowed = candidates.filter((c) => canSendJobSearchEmail(c.email));
  const result: RunResult = {
    enabled,
    dryRun,
    candidates: candidates.length,
    allowed: allowed.length,
    sent: 0,
    failed: 0,
  };
  if (!enabled || dryRun) {
    console.log(`[jobSearchEmails] ${label}: not sent`, result);
    return result;
  }
  for (const candidate of allowed) {
    try {
      const token = await reminderTokenFor(ctx, candidate.email, candidate.userId);
      const { rendered, idempotencyKey } = render(candidate, token.links);
      const delivery = await sendOne(candidate.email, rendered, token, idempotencyKey);
      if (delivery.status !== 'sent') {
        console.error(`[jobSearchEmails] ${label} ${delivery.status} (${delivery.code})`);
        result.failed++;
        continue;
      }
      await mark(candidate, { tokenId: token.tokenId, resendMessageId: delivery.providerId });
      result.sent++;
    } catch (error) {
      // The token or the mark mutation failed: unmarked, so the next run may send it again.
      console.error(`[jobSearchEmails] ${label} failed (${error instanceof Error ? error.name : 'unknown'})`);
      result.failed++;
    }
  }
  console.log(`[jobSearchEmails] ${label}`, result);
  return result;
}

type WeeklyCandidate = FunctionReturnType<
  typeof internal.jobSearchReminders.weeklyPlanCandidates
>['candidates'][number];

type FollowUpPage = FunctionReturnType<typeof internal.jobSearchReminders.followUpCandidates>;
type FollowUpCandidate = FollowUpPage['candidates'][number];

const runArgs = { dryRun: v.optional(v.boolean()), now: v.optional(v.number()) };

/** Monday morning: this week's plan. */
export const runWeeklyPlan = internalAction({
  args: runArgs,
  handler: async (ctx, { dryRun = false, now = Date.now() }): Promise<RunResult> => {
    // Keyed by user: the pages walk `by_lastSeenAt`, so a user seen again while
    // this runs moves to the end of the index and comes back in a later page.
    const candidates = new Map<string, WeeklyCandidate>();
    let cursor: string | null = null;
    for (;;) {
      const page: { candidates: WeeklyCandidate[]; continueCursor: string; isDone: boolean } = await ctx.runQuery(
        internal.jobSearchReminders.weeklyPlanCandidates,
        { now, cursor },
      );
      for (const candidate of page.candidates) candidates.set(candidate.userId, candidate);
      if (page.isDone) break;
      cursor = page.continueCursor;
    }
    return runBatch(ctx, 'weekly plan', [...candidates.values()], dryRun, {
      render: (c, unsubscribe) => ({
        rendered: renderWeeklyPlanEmail({
          locale: c.locale,
          name: c.name,
          week: c.week,
          goals: c.goals,
          streak: c.streak,
          first: c.first,
          appUrl: appUrl(),
          unsubscribeUrl: unsubscribe.page,
        }),
        idempotencyKey: `weekly-plan:${c.userId}:${c.weekStart}`,
      }),
      mark: (c, delivery) =>
        ctx.runMutation(internal.jobSearchReminders.markWeeklySent, {
          delivery,
          userId: c.userId,
          weekStart: c.weekStart,
        }),
    });
  },
});

/**
 * Daily: applications the app asks to follow up (`followUpEmailDue`), at most
 * FOLLOW_UP_DAILY_CAP emails a day to allowed recipients. One action reads at
 * most MAX_FOLLOW_UP_PAGES pages; when it stops there with pages left and the
 * cap not reached, a continuation picks the scan up where it stopped, with
 * the same `now` and what is left of the cap.
 */
export const runFollowUps = internalAction({
  args: {
    ...runArgs,
    continueFrom: v.optional(v.object({ page: followUpPageValidator, remaining: v.number() })),
  },
  handler: async (ctx, { dryRun = false, now = Date.now(), continueFrom }): Promise<RunResult> => {
    const cap = continueFrom?.remaining ?? FOLLOW_UP_DAILY_CAP;
    // With the emails off nothing is sent and nobody is allowed, so one page is enough for the log.
    const maxPages = jobSearchEmailsEnabled() || dryRun ? MAX_FOLLOW_UP_PAGES : 1;
    const seen: FollowUpCandidate[] = [];
    let allowed = 0;
    let page: FollowUpPage['next'] | undefined = continueFrom?.page;
    for (let read = 0; read < maxPages && page !== null && allowed < cap; read++) {
      const result: FollowUpPage = await ctx.runQuery(internal.jobSearchReminders.followUpCandidates, {
        now,
        ...(page ? { page } : {}),
      });
      for (const candidate of result.candidates) {
        if (allowed >= cap) break;
        seen.push(candidate);
        if (canSendJobSearchEmail(candidate.email)) allowed++;
      }
      page = result.next;
    }
    const run = await runBatch(ctx, 'follow-ups', seen, dryRun, {
      render: (c, unsubscribe) => ({
        rendered: renderFollowUpEmail({ ...c, appUrl: appUrl(), unsubscribeUrl: unsubscribe.page }),
        idempotencyKey: `follow-up:${c.jobId}`,
      }),
      mark: (c, delivery) =>
        ctx.runMutation(internal.jobSearchReminders.markFollowUpReminded, { delivery, jobId: c.jobId, at: now }),
    });
    if (run.enabled && !dryRun && page && allowed < cap) {
      await ctx.scheduler.runAfter(0, internal.sendJobSearchEmails.runFollowUps, {
        now,
        continueFrom: { page, remaining: cap - allowed },
      });
    }
    return run;
  },
});

/** Hourly: interviews in the next 48 h. */
export const runInterviewReminders = internalAction({
  args: runArgs,
  handler: async (ctx, { dryRun = false, now = Date.now() }): Promise<RunResult> => {
    const candidates = await ctx.runQuery(internal.jobSearchReminders.interviewCandidates, { now });
    return runBatch(ctx, 'interview reminders', candidates, dryRun, {
      render: (c, unsubscribe) => ({
        rendered: renderInterviewReminderEmail({ ...c, appUrl: appUrl(), unsubscribeUrl: unsubscribe.page }),
        idempotencyKey: `interview:${c.jobId}:${c.interviewAt}`,
      }),
      mark: (c, delivery) =>
        ctx.runMutation(internal.jobSearchReminders.markInterviewReminded, {
          delivery,
          jobId: c.jobId,
          interviewAt: c.interviewAt,
        }),
    });
  },
});

/** Daily: next actions due in the next 36 h (live tracker). */
export const runDeadlineReminders = internalAction({
  args: runArgs,
  handler: async (ctx, { dryRun = false, now = Date.now() }): Promise<RunResult> => {
    const candidates = await ctx.runQuery(internal.jobSearchReminders.deadlineCandidates, { now });
    return runBatch(ctx, 'deadline reminders', candidates, dryRun, {
      render: (c, unsubscribe) => ({
        rendered: renderDeadlineEmail({ ...c, appUrl: appUrl(), unsubscribeUrl: unsubscribe.page }),
        idempotencyKey: `deadline:${c.jobId}:${c.dueAt}`,
      }),
      mark: (c, delivery) =>
        ctx.runMutation(internal.jobSearchReminders.markDeadlineReminded, { delivery, jobId: c.jobId, dueAt: c.dueAt }),
    });
  },
});

/** Hourly: moves past interviews on to the next one, then the thank-you note after an interview (live tracker). */
export const runThankYouReminders = internalAction({
  args: runArgs,
  handler: async (ctx, { dryRun = false, now = Date.now() }): Promise<RunResult> => {
    if (!dryRun) await ctx.runMutation(internal.jobSearchReminders.advancePastInterviews, { now });
    const candidates = await ctx.runQuery(internal.jobSearchReminders.thankYouCandidates, { now });
    return runBatch(ctx, 'thank-you reminders', candidates, dryRun, {
      render: (c, unsubscribe) => ({
        rendered: renderThankYouEmail({ ...c, appUrl: appUrl(), unsubscribeUrl: unsubscribe.page }),
        idempotencyKey: `thank-you:${c.jobId}:${c.interviewAt}`,
      }),
      mark: (c, delivery) =>
        ctx.runMutation(internal.jobSearchReminders.markThankYouReminded, {
          delivery,
          jobId: c.jobId,
          interviewAt: c.interviewAt,
        }),
    });
  },
});
