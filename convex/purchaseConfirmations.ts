import { v } from 'convex/values';
import { internal } from './_generated/api';
import type { Id } from './_generated/dataModel';
import { internalMutation, type MutationCtx } from './_generated/server';
import { isPurchaseConfirmationPlan, type PurchaseConfirmationArg } from './lib/validators';
import { claimAttempt, EMAIL_MAX_ATTEMPTS, EMAIL_RETRY_DELAYS_MS, resolveAttempt } from './lib/email/transactional';

/**
 * The transactional retry policy (`lib/email/transactional.ts`) under the
 * names `withdrawals.ts` and the tests import. A later grant of the same
 * checkout starts a new round after a failure.
 */
export const PURCHASE_CONFIRMATION_MAX_ATTEMPTS = EMAIL_MAX_ATTEMPTS;
export const PURCHASE_CONFIRMATION_RETRY_DELAYS_MS = EMAIL_RETRY_DELAYS_MS;

/** Rows a later grant may send again: nothing went out (or the kill switch held it). */
const RESENDABLE_STATUSES = new Set(['failed', 'skipped']);

function bySession(ctx: Pick<MutationCtx, 'db'>, stripeCheckoutSessionId: string) {
  return ctx.db
    .query('purchaseConfirmations')
    .withIndex('by_session', (q) => q.eq('stripeCheckoutSessionId', stripeCheckoutSessionId))
    .first();
}

/**
 * Record the purchase (and the buyer's start request) once per checkout
 * session and schedule its confirmation email. The webhook and verify-session
 * process the same purchase under different event ids, so the session id is
 * the dedupe key. Called by `billing.processStripeWebhook` only when that call
 * granted the plan. A row whose email failed is sent again; one that was sent,
 * may have been sent or is still pending is left alone.
 */
export async function schedulePurchaseConfirmationOnce(
  ctx: MutationCtx,
  input: {
    userId: Id<'users'>;
    stripeCheckoutSessionId: string;
    planCode: string;
    confirmation: PurchaseConfirmationArg;
  },
): Promise<void> {
  const { userId, stripeCheckoutSessionId, planCode, confirmation } = input;
  if (!isPurchaseConfirmationPlan(planCode)) return;

  const existing = await bySession(ctx, stripeCheckoutSessionId);
  if (existing && !RESENDABLE_STATUSES.has(existing.emailStatus)) return;
  if (existing) {
    await ctx.db.patch(existing._id, { emailStatus: 'scheduled', attempts: 0 });
  } else {
    await ctx.db.insert('purchaseConfirmations', {
      stripeCheckoutSessionId,
      userId,
      planCode,
      ...confirmation,
      locale: confirmation.locale ?? 'es',
      createdAt: Date.now(),
      emailStatus: 'scheduled',
      attempts: 0,
    });
  }
  await ctx.scheduler.runAfter(0, internal.purchaseConfirmationEmails.send, { stripeCheckoutSessionId });
}

/**
 * Start one send attempt: returns what the email needs, the address and name
 * read from the account now, or null when nothing is pending.
 */
export const claimDelivery = internalMutation({
  args: { stripeCheckoutSessionId: v.string() },
  handler: async (ctx, { stripeCheckoutSessionId }) => {
    const row = await bySession(ctx, stripeCheckoutSessionId);
    const attempt = row && claimAttempt({ status: row.emailStatus, attempts: row.attempts });
    if (!row || !attempt) return null;
    await ctx.db.patch(row._id, { attempts: attempt });
    const user = await ctx.db.get(row.userId);
    return {
      attempt,
      email: user?.email,
      name: user?.name,
      planCode: row.planCode,
      locale: row.locale,
      amountTotal: row.amountTotal,
      currency: row.currency,
      paidAt: row.paidAt,
      immediateStartRequested: row.immediateStartRequested,
      // Decides the terms in the email: tools-only, or the old contract when absent.
      contractVersion: row.contractVersion,
    };
  },
});

/** Outcome of one attempt: retry with backoff or final, as `resolveAttempt` decides. */
export const recordDelivery = internalMutation({
  args: {
    stripeCheckoutSessionId: v.string(),
    attempt: v.number(),
    status: v.union(v.literal('sent'), v.literal('failed'), v.literal('unconfirmed'), v.literal('skipped')),
    retryable: v.boolean(),
    providerId: v.optional(v.string()),
  },
  handler: async (ctx, { stripeCheckoutSessionId, ...report }) => {
    const row = await bySession(ctx, stripeCheckoutSessionId);
    if (!row) return { retrying: false };
    const resolution = resolveAttempt({ status: row.emailStatus, attempts: row.attempts }, report, Date.now());
    if (resolution.kind === 'retry') {
      await ctx.scheduler.runAfter(resolution.delayMs, internal.purchaseConfirmationEmails.send, {
        stripeCheckoutSessionId,
      });
      return { retrying: true };
    }
    if (resolution.kind === 'final') {
      await ctx.db.patch(row._id, {
        emailStatus: resolution.status,
        ...(resolution.sentAt !== undefined && { sentAt: resolution.sentAt }),
        ...(resolution.providerId && { providerId: resolution.providerId }),
      });
    }
    return { retrying: false };
  },
});
