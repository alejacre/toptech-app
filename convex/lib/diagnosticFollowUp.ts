import type { MutationCtx } from '../_generated/server';
import { internal } from '../_generated/api';
import { UNSUBSCRIBE_TOKEN_TTL_MS } from './unsubscribeTokens';

/** How long after a completed diagnostic the campaign follow-up goes out. */
export const DIAGNOSTIC_FOLLOW_UP_DELAY_MS = 24 * 60 * 60 * 1000;

/**
 * No follow-up goes out in the last 3 hours before `sendBefore`: nobody gets
 * the offer minutes before its code expires. Checked when scheduling, when
 * planning an attempt and in the final per-send claim.
 */
export const FOLLOW_UP_CUTOFF_MS = 3 * 60 * 60 * 1000;
export const followUpCutoff = (sendBefore: number) => sendBefore - FOLLOW_UP_CUTOFF_MS;

/**
 * Called by `careerDiagnosticLeads.submit`: when the follow-up automation is
 * on and its deadline is more than 24 h ahead, claim this address's slot (its
 * delivery token for the automation's edition, due in 24 h) and schedule
 * `sendDiagnosticFollowUp` for then. Only for an
 * address that is, or is about to be, a subscriber (`willSubscribe`: the lead
 * ticked the marketing box, so a double opt-in starts now): nothing is kept
 * for anyone else. An address that already holds a slot for this automation
 * (scheduled, attempted or sent, on any edition) gets no second one. The run checks everything again
 * (convex/newsletterCampaign.ts) and releases the slot when it sends nothing.
 */
export async function scheduleDiagnosticFollowUp(
  ctx: Pick<MutationCtx, 'db' | 'scheduler'>,
  email: string,
  willSubscribe: boolean,
) {
  const config = await ctx.db
    .query('newsletterAutomations')
    .withIndex('by_key', (q) => q.eq('key', 'diagnosticFollowUp'))
    .first();
  const editionId = config?.editionId;
  if (!config?.enabled || !editionId || config.sendBefore === undefined) return false;
  const now = Date.now();
  // Switched on ahead of time: diagnostics before `startsAt` get none.
  if (config.startsAt !== undefined && now < config.startsAt) return false;
  if (now + DIAGNOSTIC_FOLLOW_UP_DELAY_MS >= followUpCutoff(config.sendBefore)) return false;
  if (!willSubscribe) {
    const subscriber = await ctx.db
      .query('newsletterSubscribers')
      .withIndex('by_email', (q) => q.eq('email', email))
      .first();
    if (subscriber?.status !== 'active' && subscriber?.status !== 'pending') return false;
  }
  // One slot per address for this automation, whatever edition it was for.
  const slot = await ctx.db
    .query('newsletterUnsubscribeTokens')
    .withIndex('by_automation_email', (q) => q.eq('automation', 'diagnosticFollowUp').eq('email', email))
    .first();
  if (slot) return false;
  const dueAt = now + DIAGNOSTIC_FOLLOW_UP_DELAY_MS;
  const slotId = await ctx.db.insert('newsletterUnsubscribeTokens', {
    email,
    token: crypto.randomUUID(),
    createdAt: now,
    expiresAt: now + UNSUBSCRIBE_TOKEN_TTL_MS,
    used: false,
    editionId,
    automation: 'diagnosticFollowUp',
    followUpDueAt: dueAt,
    followUpAttempts: 0,
  });
  // The job carries its slot: a replaced or missing slot sends nothing.
  await ctx.scheduler.runAfter(DIAGNOSTIC_FOLLOW_UP_DELAY_MS, internal.newsletterCampaign.sendDiagnosticFollowUp, {
    slotId,
  });
  return true;
}
