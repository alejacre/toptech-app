// @vitest-environment node
/**
 * First-party conversion funnel (audit CONV-01): cookie-less, consent-free
 * daily counters for signup -> pricing -> checkout -> purchase. They hold
 * no user id, email or career data, only a day, a step and a count.
 */
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { api } from '../../../convex/_generated/api';
import { makeConvexTest, TEST_BRIDGE_SECRET as BRIDGE_SECRET, type ConvexTestHarness } from '../_convex-test-setup';
import { linkOrCreateUserForNewAccount } from '../../../convex/lib/authUserLink';

beforeEach(() => {
  process.env.STRIPE_WEBHOOK_BRIDGE_SECRET = BRIDGE_SECRET;
});
afterEach(() => {
  delete process.env.STRIPE_WEBHOOK_BRIDGE_SECRET;
});

async function adminFunnel(t: ConvexTestHarness, days?: number) {
  const adminId = await t.run((ctx) => ctx.db.insert('users', { email: 'admin@test.com', isAdmin: true }));
  return t.withIdentity({ subject: adminId as string }).query(api.funnelCounts.getConversionFunnel, { days });
}

async function seedPayingUser(t: ConvexTestHarness) {
  await t.run(async (ctx) => {
    const uid = await ctx.db.insert('users', { email: 'paying@test.com' });
    await ctx.db.insert('stripeCustomers', {
      userId: uid,
      stripeCustomerId: 'cus_paying',
      email: 'paying@test.com',
      createdAt: Date.now(),
      updatedAt: Date.now(),
    });
  });
}

function checkoutCompleted(stripeEventId: string, stripeCheckoutSessionId = 'cs_1') {
  return {
    bridgeSecret: BRIDGE_SECRET,
    stripeEventId,
    type: 'checkout.session.completed',
    createdAt: Date.now(),
    stripeCustomerId: 'cus_paying',
    stripeCheckoutSessionId,
    status: 'active' as const,
    planCode: 'pro_3m_150' as const,
  };
}

describe('funnelCounts.record (server bridge)', () => {
  it('rejects calls without the bridge secret, so browsers cannot inflate the funnel', async () => {
    const t = makeConvexTest();
    await expect(t.mutation(api.funnelCounts.record, { step: 'pricing_viewed' })).rejects.toThrow(
      /Unauthorized server-bridge call/,
    );
  });

  it('counts pricing views and checkout starts per day without storing who', async () => {
    const t = makeConvexTest();
    await t.mutation(api.funnelCounts.record, { bridgeSecret: BRIDGE_SECRET, step: 'pricing_viewed' });
    await t.mutation(api.funnelCounts.record, { bridgeSecret: BRIDGE_SECRET, step: 'pricing_viewed' });
    await t.mutation(api.funnelCounts.record, { bridgeSecret: BRIDGE_SECRET, step: 'checkout_started' });

    const funnel = await adminFunnel(t);
    expect(funnel.totals).toMatchObject({ pricing_viewed: 2, checkout_started: 1, purchase_completed: 0 });

    const rows = await t.run((ctx) => ctx.db.query('funnelDailyCounts').collect());
    for (const row of rows) {
      expect(Object.keys(row).sort()).toEqual(['_creationTime', '_id', 'count', 'day', 'step']);
    }
  });

  it('does not let the bridge record server-only steps (signup, purchase)', async () => {
    const t = makeConvexTest();
    await expect(
      t.mutation(api.funnelCounts.record, { bridgeSecret: BRIDGE_SECRET, step: 'purchase_completed' as never }),
    ).rejects.toThrow();
    await expect(
      t.mutation(api.funnelCounts.record, { bridgeSecret: BRIDGE_SECRET, step: 'purchase_free' as never }),
    ).rejects.toThrow();
  });
});

describe('server-side funnel steps', () => {
  it('counts signup_completed when a brand-new account creates a user', async () => {
    const t = makeConvexTest();
    await t.run((ctx) => linkOrCreateUserForNewAccount(ctx, { email: 'new@example.com', emailVerified: true }));
    const funnel = await adminFunnel(t);
    expect(funnel.totals.signup_completed).toBe(1);
  });

  it('does not count a password sign-up before its email is verified', async () => {
    const t = makeConvexTest();
    await t.run((ctx) => linkOrCreateUserForNewAccount(ctx, { email: 'unverified@example.com', emailVerified: false }));
    const funnel = await adminFunnel(t);
    expect(funnel.totals.signup_completed).toBe(0);
  });

  it('does not count a sign-in that links an existing user row', async () => {
    const t = makeConvexTest();
    await t.run((ctx) =>
      ctx.db.insert('users', { email: 'legacy@example.com', normalizedEmail: 'legacy@example.com' }),
    );
    await t.run((ctx) => linkOrCreateUserForNewAccount(ctx, { email: 'legacy@example.com', emailVerified: true }));
    const funnel = await adminFunnel(t);
    expect(funnel.totals.signup_completed).toBe(0);
  });

  it('counts purchase_completed once per checkout, even when verify-session and the webhook both land', async () => {
    const t = makeConvexTest();
    await seedPayingUser(t);
    await t.mutation(api.billing.processStripeWebhook, checkoutCompleted('verify_cs_1'));
    await t.mutation(api.billing.processStripeWebhook, checkoutCompleted('evt_1'));
    await t.mutation(api.billing.processStripeWebhook, checkoutCompleted('evt_1'));

    const funnel = await adminFunnel(t);
    expect(funnel.totals.purchase_completed).toBe(1);
  });

  it('counts a subscription checkout once even after a later update clears the session id', async () => {
    const t = makeConvexTest();
    await seedPayingUser(t);
    const recurring = {
      ...checkoutCompleted('evt_sub_checkout', 'cs_sub'),
      planCode: 'followup_monthly_1999' as const,
      stripeSubscriptionId: 'sub_1',
    };
    await t.mutation(api.billing.processStripeWebhook, recurring);
    await t.mutation(api.billing.processStripeWebhook, {
      bridgeSecret: BRIDGE_SECRET,
      stripeEventId: 'evt_sub_updated',
      type: 'customer.subscription.updated',
      createdAt: Date.now() + 1000,
      stripeCustomerId: 'cus_paying',
      stripeSubscriptionId: 'sub_1',
      status: 'active',
      planCode: 'followup_monthly_1999',
    });
    await t.mutation(api.billing.processStripeWebhook, {
      ...recurring,
      stripeEventId: 'verify_cs_sub',
      createdAt: Date.now() + 2000,
    });

    const funnel = await adminFunnel(t);
    expect(funnel.totals.purchase_completed).toBe(1);
  });

  it('counts a 100% voucher checkout as purchase_free, never as a paid purchase', async () => {
    const t = makeConvexTest();
    await seedPayingUser(t);
    const free = {
      ...checkoutCompleted('evt_free', 'cs_free'),
      voucherRedemption: { amountDiscount: 15000, currency: 'eur', promotionCodeId: 'promo_1' },
    };
    await t.mutation(api.billing.processStripeWebhook, free);
    await t.mutation(api.billing.processStripeWebhook, { ...free, stripeEventId: 'verify_cs_free' });

    const funnel = await adminFunnel(t);
    expect(funnel.totals).toMatchObject({ purchase_completed: 0, purchase_free: 1 });
    expect(funnel.rates.checkoutToPurchasePct).toBe(0);
  });

  it('does not count a second checkout that the overlap guard rejected', async () => {
    const t = makeConvexTest();
    await seedPayingUser(t);
    await t.mutation(api.billing.processStripeWebhook, checkoutCompleted('evt_1', 'cs_1'));
    const second = await t.mutation(api.billing.processStripeWebhook, checkoutCompleted('evt_2', 'cs_2'));
    expect(second).toMatchObject({ overlapPrevented: true });

    const funnel = await adminFunnel(t);
    expect(funnel.totals.purchase_completed).toBe(1);
  });
});

describe('funnelCounts.getConversionFunnel', () => {
  it('is admin-only', async () => {
    const t = makeConvexTest();
    const userId = await t.run((ctx) => ctx.db.insert('users', { email: 'user@test.com' }));
    await expect(
      t.withIdentity({ subject: userId as string }).query(api.funnelCounts.getConversionFunnel, {}),
    ).rejects.toThrow(/Not authorized/);
  });

  it('only sums days inside the lookback window and returns step-to-step rates', async () => {
    const t = makeConvexTest();
    const day = (offset: number) => new Date(Date.now() - offset * 86_400_000).toISOString().slice(0, 10);
    await t.run(async (ctx) => {
      await ctx.db.insert('funnelDailyCounts', { day: day(0), step: 'pricing_viewed', count: 10 });
      await ctx.db.insert('funnelDailyCounts', { day: day(0), step: 'checkout_started', count: 4 });
      await ctx.db.insert('funnelDailyCounts', { day: day(0), step: 'purchase_completed', count: 1 });
      await ctx.db.insert('funnelDailyCounts', { day: day(40), step: 'pricing_viewed', count: 99 });
    });

    const funnel = await adminFunnel(t, 30);
    expect(funnel.totals).toEqual({
      signup_completed: 0,
      pricing_viewed: 10,
      checkout_started: 4,
      purchase_completed: 1,
      purchase_free: 0,
    });
    expect(funnel.rates).toEqual({ pricingToCheckoutPct: 40, checkoutToPurchasePct: 25 });
  });
});
