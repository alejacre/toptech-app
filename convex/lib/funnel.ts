import { v, type VLiteral } from 'convex/values';
import type { MutationCtx } from '../_generated/server';
import { bumpDailyCounter } from './dailyCounter';

/** Funnel steps; see convex/funnelCounts.ts for what each one counts. */
export const FUNNEL_STEPS = [
  'signup_completed',
  'pricing_viewed',
  'checkout_started',
  'purchase_completed',
  'purchase_free',
] as const;
export type FunnelStep = (typeof FUNNEL_STEPS)[number];

export const funnelStepValidator = v.union(
  ...(FUNNEL_STEPS.map((step) => v.literal(step)) as [VLiteral<FunnelStep>, ...VLiteral<FunnelStep>[]]),
);

/** Increment today's counter for a step. Call from the mutation where it happens. */
export async function recordFunnelStep(ctx: Pick<MutationCtx, 'db'>, step: FunnelStep): Promise<void> {
  await bumpDailyCounter(ctx, 'funnelDailyCounts', { step });
}

/**
 * Count a purchase once per Stripe checkout session: `purchase_completed` when
 * money changed hands, `purchase_free` for a 100% voucher, so free grants
 * never inflate the paid conversion rate. verify-session and the
 * webhook both deliver the same session, and later subscription updates can
 * clear the session id on billingSubscriptions, so the dedupe key lives in
 * its own short-lived table (`funnelPurchaseMarks`, swept after 90 days).
 */
export async function recordPurchaseOnce(
  ctx: Pick<MutationCtx, 'db'>,
  stripeCheckoutSessionId: string,
  kind: 'purchase_completed' | 'purchase_free',
): Promise<void> {
  const seen = await ctx.db
    .query('funnelPurchaseMarks')
    .withIndex('by_session', (q) => q.eq('stripeCheckoutSessionId', stripeCheckoutSessionId))
    .first();
  if (seen) return;
  await ctx.db.insert('funnelPurchaseMarks', { stripeCheckoutSessionId, createdAt: Date.now() });
  await recordFunnelStep(ctx, kind);
}
