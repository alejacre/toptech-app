import { internalMutation, mutation, query } from './_generated/server';
import { internal } from './_generated/api';
import { v } from 'convex/values';
import { requireBridgeSecret } from './lib/bridgeAuth';
import { requireAdmin } from './lib/authHelpers';
import { FUNNEL_STEPS, recordFunnelStep, type FunnelStep } from './lib/funnel';
import { dayWindow } from './lib/dailyCounter';
import { DAY_MS } from './lib/time';
import { retentionDaysOf } from './lib/tables';

/**
 * First-party conversion funnel (audit CONV-01). Every step is counted
 * server-side, regardless of analytics consent, into one row per (UTC day,
 * step). Rows hold no user id, email, IP or career data, so they are
 * anonymous aggregates: no cookie, no consent and no retention sweep needed
 * (at most five rows a day). Purchase dedupe keys are swept after 90 days.
 *
 * - signup_completed: a new account whose inbox is verified
 *   (convex/lib/authUserLink.ts): at creation for OAuth and One Tap, at the
 *   OTP for password sign-ups (abandoned ones are not counted).
 * - pricing_viewed: pricing page beacon via /api/funnel (IP rate limited).
 * - checkout_started: a Stripe Checkout session created (/api/billing/checkout).
 * - purchase_completed: a paid checkout session granted a plan for the first
 *   time (convex/billing.ts processStripeWebhook), once per checkout session.
 * - purchase_free: the same for a 100% voucher checkout. Kept apart so free
 *   grants never count as paid conversions (checkoutToPurchasePct is paid only).
 */

/**
 * Server-bridge entry for the steps observed in Next.js routes. The bridge
 * secret keeps browsers out; the calling route applies the IP rate limit.
 * Signup and purchase are recorded inside Convex and are not accepted here.
 */
export const record = mutation({
  args: {
    bridgeSecret: v.optional(v.string()),
    step: v.union(v.literal('pricing_viewed'), v.literal('checkout_started')),
  },
  returns: v.null(),
  handler: async (ctx, { bridgeSecret, step }) => {
    requireBridgeSecret(bridgeSecret);
    await recordFunnelStep(ctx, step);
    return null;
  },
});

const MAX_LOOKBACK_DAYS = 400;

type StepTotals = Record<FunnelStep, number>;

function emptyTotals(): StepTotals {
  return { signup_completed: 0, pricing_viewed: 0, checkout_started: 0, purchase_completed: 0, purchase_free: 0 };
}

function pct(numerator: number, denominator: number): number {
  return denominator > 0 ? Math.round((numerator / denominator) * 100) : 0;
}

/** Admin: totals, step-to-step rates and a daily series for the last `days` days. */
export const getConversionFunnel = query({
  args: { days: v.optional(v.number()) },
  handler: async (ctx, { days = 30 }) => {
    await requireAdmin(ctx);
    const { window, sinceDay } = dayWindow(days, MAX_LOOKBACK_DAYS);
    const rows = await ctx.db
      .query('funnelDailyCounts')
      .withIndex('by_day_step', (q) => q.gte('day', sinceDay))
      .take(window * FUNNEL_STEPS.length);

    const totals = emptyTotals();
    const byDay = new Map<string, StepTotals>();
    for (const row of rows) {
      totals[row.step] += row.count;
      const dayTotals = byDay.get(row.day) ?? emptyTotals();
      dayTotals[row.step] += row.count;
      byDay.set(row.day, dayTotals);
    }

    return {
      days: window,
      totals,
      rates: {
        pricingToCheckoutPct: pct(totals.checkout_started, totals.pricing_viewed),
        checkoutToPurchasePct: pct(totals.purchase_completed, totals.checkout_started),
      },
      daily: [...byDay.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([day, counts]) => ({ day, ...counts })),
    };
  },
});

const PURCHASE_MARK_RETENTION_DAYS = retentionDaysOf('funnelPurchaseMarks');
const CLEANUP_BATCH_SIZE = 500;

/** Daily sweep of purchase dedupe keys; the counters themselves are anonymous and kept. */
export const cleanupPurchaseMarks = internalMutation({
  args: {},
  returns: v.number(),
  handler: async (ctx) => {
    const cutoff = Date.now() - PURCHASE_MARK_RETENTION_DAYS * DAY_MS;
    const old = await ctx.db
      .query('funnelPurchaseMarks')
      .withIndex('by_created', (q) => q.lt('createdAt', cutoff))
      .take(CLEANUP_BATCH_SIZE);
    for (const row of old) await ctx.db.delete(row._id);
    if (old.length === CLEANUP_BATCH_SIZE) {
      await ctx.scheduler.runAfter(0, internal.funnelCounts.cleanupPurchaseMarks, {});
    }
    return old.length;
  },
});
