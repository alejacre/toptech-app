// @vitest-environment node
/**
 * What a signed-out caller may use, and how long each plan a Stripe event
 * grants lasts, through the Convex functions (`getMyEntitlements`,
 * `processStripeWebhook`). Both are security-sensitive: a regression could
 * grant premium access to free users or extend a plan forever.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { api } from '../../../convex/_generated/api';
import type { Doc } from '../../../convex/_generated/dataModel';
import { makeConvexTest, TEST_BRIDGE_SECRET, type ConvexTestHarness } from '../_convex-test-setup';

const DAY_MS = 24 * 60 * 60 * 1000;
const FREE_LIMITS = {
  cvRoast: 1,
  salary: 1,
  linkedin: 1,
  mockInterview: 3,
  coverLetter: 0,
  resumeBuilder: 3,
  jobFit: 2,
  selfMapping: 1,
};

beforeEach(() => {
  process.env.STRIPE_WEBHOOK_BRIDGE_SECRET = TEST_BRIDGE_SECRET;
});
afterEach(() => {
  delete process.env.STRIPE_WEBHOOK_BRIDGE_SECRET;
});

describe('getMyEntitlements for a signed-out caller', () => {
  it('is the Free plan on the basic model, a lifetime allowance with nothing used', async () => {
    const entitlements = await makeConvexTest().query(api.billing.getMyEntitlements, {});

    expect(entitlements).toEqual({
      isAuthenticated: false,
      planCode: 'free',
      status: 'none',
      modelTier: 'haiku',
      canUsePremium: false,
      featureLimit: 1,
      usageWindow: 'lifetime',
      perFeatureLimits: FREE_LIMITS,
      limitByFeature: FREE_LIMITS,
      remainingByFeature: FREE_LIMITS,
    });
  });
});

async function grant(
  t: ConvexTestHarness,
  planCode: Doc<'billingSubscriptions'>['planCode'],
  extra: { currentPeriodEnd?: number; status?: 'active' | 'past_due' } = {},
): Promise<Doc<'billingSubscriptions'>> {
  await t.run(async (ctx) => {
    const userId = await ctx.db.insert('users', { email: 'buyer@test.com' });
    await ctx.db.insert('stripeCustomers', {
      userId,
      stripeCustomerId: 'cus_buyer',
      createdAt: Date.now(),
      updatedAt: Date.now(),
    });
  });
  const result = await t.mutation(api.billing.processStripeWebhook, {
    bridgeSecret: TEST_BRIDGE_SECRET,
    stripeEventId: `evt_${planCode}`,
    type: 'checkout.session.completed',
    createdAt: Date.now(),
    stripeCustomerId: 'cus_buyer',
    stripeCheckoutSessionId: `cs_${planCode}`,
    planCode,
    status: extra.status ?? 'active',
    ...(extra.currentPeriodEnd !== undefined && { currentPeriodEnd: extra.currentPeriodEnd }),
  });
  expect(result.status).toBe('processed');
  const row = await t.run((ctx) => ctx.db.query('billingSubscriptions').first());
  if (!row) throw new Error('no subscription row');
  return row;
}

describe('plan length granted by a checkout', () => {
  it.each([
    ['pro_3m_150', 90],
    ['elite_3m_500', 90],
    ['elite_6m_1500', 180],
    // The legacy one-off must not silently become longer than Pro.
    ['premium_3m_oneoff', 90],
  ] as const)('%s lasts %i days from the grant when Stripe sends no period end', async (planCode, days) => {
    const before = Date.now();
    const row = await grant(makeConvexTest(), planCode);
    expect(row.expiresAt).toBeGreaterThanOrEqual(before + days * DAY_MS);
    expect(row.expiresAt).toBeLessThanOrEqual(Date.now() + days * DAY_MS);
  });

  it('ends a one-off plan at the period end Stripe sends', async () => {
    const end = Date.now() + 1_000_000;
    const row = await grant(makeConvexTest(), 'pro_3m_150', { currentPeriodEnd: end });
    expect(row.expiresAt).toBe(end);
  });

  it.each(['pro_monthly_4900', 'followup_monthly_1999', 'basic_monthly_19'] as const)(
    'gives the recurring %s no fixed expiry',
    async (planCode) => {
      const row = await grant(makeConvexTest(), planCode);
      expect(row.expiresAt).toBeUndefined();
    },
  );

  it('stores the status the event carries', async () => {
    const row = await grant(makeConvexTest(), 'pro_3m_150', { status: 'past_due' });
    expect(row.status).toBe('past_due');
  });
});
