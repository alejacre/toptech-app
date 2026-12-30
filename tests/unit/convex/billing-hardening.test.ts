// @vitest-environment node
/**
 * Billing hardening (audit 2026-10-09, B-01, B-08..B-13): recurring plans end
 * without a webhook, stored status follows expiry, retried events never extend
 * or re-activate a plan, and lower plans cannot be bought on top of higher ones.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { api, internal } from '../../../convex/_generated/api';
import { makeConvexTest, TEST_BRIDGE_SECRET as BRIDGE_SECRET, type ConvexTestHarness } from '../_convex-test-setup';
import { getUserEntitlements } from '../../../convex/lib/billingHelpers';
import { mockDb, mockSubscription, DEFAULT_USER_ID } from '../../helpers/convex-mock-factory';

/** A recurring plan stays usable 3 days past its period end without a renewal event. */
const RECURRING_GRACE_MS = 3 * 24 * 60 * 60 * 1000;

const DAY = 24 * 60 * 60 * 1000;

async function entitlementsFor(sub: ReturnType<typeof mockSubscription>, now = Date.now()) {
  const db = mockDb({ billingSubscriptions: [sub] });
  return getUserEntitlements(db as never, DEFAULT_USER_ID as never, null, now);
}

describe('recurring plans expire at read time (B-01)', () => {
  it('ends a monthly plan whose period ended longer ago than the grace window', async () => {
    const now = Date.now();
    const result = await entitlementsFor(
      mockSubscription({
        planCode: 'pro_monthly_4900',
        status: 'active',
        currentPeriodEnd: now - RECURRING_GRACE_MS - 1,
        createdAt: now - 40 * DAY,
      }),
      now,
    );
    expect(result).toMatchObject({ planCode: 'free', status: 'expired', canUsePremium: false });
  });

  it('keeps a monthly plan inside the grace window after its period end', async () => {
    const now = Date.now();
    const result = await entitlementsFor(
      mockSubscription({
        planCode: 'pro_monthly_4900',
        status: 'active',
        currentPeriodEnd: now - DAY,
        createdAt: now - 31 * DAY,
      }),
      now,
    );
    expect(result).toMatchObject({ planCode: 'pro_monthly_4900', canUsePremium: true });
  });

  it('ends a monthly plan with no period data one month after it started', async () => {
    const now = Date.now();
    const result = await entitlementsFor(
      mockSubscription({ planCode: 'pro_monthly_4900', status: 'active', createdAt: now - 163 * DAY }),
      now,
    );
    expect(result).toMatchObject({ planCode: 'free', status: 'expired' });
  });

  it('keeps a recent monthly plan with no period data yet', async () => {
    const now = Date.now();
    const result = await entitlementsFor(
      mockSubscription({ planCode: 'followup_monthly_1999', status: 'active', createdAt: now - 10 * DAY }),
      now,
    );
    expect(result.planCode).toBe('followup_monthly_1999');
  });

  it('gives a legacy yearly plan a year from its period start', async () => {
    const now = Date.now();
    const result = await entitlementsFor(
      mockSubscription({
        planCode: 'basic_yearly_180',
        status: 'active',
        currentPeriodStart: now - 200 * DAY,
        createdAt: now - 200 * DAY,
      }),
      now,
    );
    expect(result).toMatchObject({ planCode: 'basic_yearly_180', status: 'active' });
  });
});

describe('billing hardening handlers', () => {
  beforeEach(() => {
    process.env.STRIPE_WEBHOOK_BRIDGE_SECRET = BRIDGE_SECRET;
  });
  afterEach(() => {
    delete process.env.STRIPE_WEBHOOK_BRIDGE_SECRET;
    vi.restoreAllMocks();
  });

  async function seedCustomer(t: ConvexTestHarness, customerId: string) {
    return t.run(async (ctx) => {
      const userId = await ctx.db.insert('users', { email: `${customerId}@test.com` });
      await ctx.db.insert('stripeCustomers', {
        userId,
        stripeCustomerId: customerId,
        email: `${customerId}@test.com`,
        createdAt: Date.now(),
        updatedAt: Date.now(),
      });
      return userId;
    });
  }

  describe('daily expiry sweep (B-01, B-13)', () => {
    it('marks lapsed one-off and recurring rows expired and leaves live ones alone', async () => {
      const t = makeConvexTest();
      vi.spyOn(console, 'log').mockImplementation(() => {});
      const now = Date.now();
      const userId = await seedCustomer(t, 'cus_sweep');
      const ids = await t.run(async (ctx) => {
        const base = { userId, createdAt: now - 200 * DAY, updatedAt: now - 200 * DAY };
        return {
          lapsedOneOff: await ctx.db.insert('billingSubscriptions', {
            ...base,
            planCode: 'pro_3m_150',
            status: 'active',
            expiresAt: now - 73 * DAY,
          }),
          liveOneOff: await ctx.db.insert('billingSubscriptions', {
            ...base,
            planCode: 'elite_3m_500',
            status: 'active',
            expiresAt: now + DAY,
          }),
          lapsedMonthly: await ctx.db.insert('billingSubscriptions', {
            ...base,
            planCode: 'pro_monthly_4900',
            status: 'active',
            lastStripeEventAt: 1_000,
          }),
          lapsedTrialing: await ctx.db.insert('billingSubscriptions', {
            ...base,
            planCode: 'pro_3m_150',
            status: 'trialing',
            expiresAt: now - DAY,
          }),
          canceled: await ctx.db.insert('billingSubscriptions', {
            ...base,
            planCode: 'followup_monthly_1999',
            status: 'canceled',
          }),
        };
      });

      const result = await t.mutation(internal.billing.expireLapsedSubscriptions, {});

      expect(result).toEqual({ expired: 3 });
      const rows = await t.run(async (ctx) => ({
        lapsedTrialing: await ctx.db.get(ids.lapsedTrialing),
        lapsedOneOff: await ctx.db.get(ids.lapsedOneOff),
        liveOneOff: await ctx.db.get(ids.liveOneOff),
        lapsedMonthly: await ctx.db.get(ids.lapsedMonthly),
        canceled: await ctx.db.get(ids.canceled),
      }));
      expect(rows.lapsedOneOff?.status).toBe('expired');
      expect(rows.liveOneOff?.status).toBe('active');
      expect(rows.lapsedMonthly?.status).toBe('expired');
      // The sweep is not a Stripe event: a later renewal event must still apply.
      expect(rows.lapsedMonthly?.lastStripeEventAt).toBe(1_000);
      expect(rows.lapsedTrialing?.status).toBe('expired');
      expect(rows.canceled?.status).toBe('canceled');
    });
  });

  describe('lower or overlapping purchases (B-09)', () => {
    it.each(['pro_3m_150', 'pro_monthly_4900', 'elite_3m_500', 'premium_3m_oneoff'] as const)(
      'blocks the follow-up plan while %s is active',
      async (active) => {
        const t = makeConvexTest();
        const userId = await t.run(async (ctx) => {
          const userId = await ctx.db.insert('users', { email: `followup-${active}@example.com` });
          await ctx.db.insert('billingSubscriptions', {
            userId,
            planCode: active,
            status: 'active',
            expiresAt: active === 'pro_monthly_4900' ? undefined : Date.now() + DAY,
            currentPeriodEnd: Date.now() + DAY,
            createdAt: Date.now(),
            updatedAt: Date.now(),
          });
          return userId;
        });

        const eligibility = await t
          .withIdentity({ subject: userId as string })
          .query(api.billing.getCheckoutEligibility, { planCode: 'followup_monthly_1999' });

        expect(eligibility).toMatchObject({ allowed: false, activePlanCode: active });
      },
    );

    it('blocks the 3-month Pro while the retired monthly Pro is still active', async () => {
      const t = makeConvexTest();
      const userId = await t.run(async (ctx) => {
        const userId = await ctx.db.insert('users', { email: 'pro-over-monthly@example.com' });
        await ctx.db.insert('billingSubscriptions', {
          userId,
          planCode: 'pro_monthly_4900',
          status: 'active',
          currentPeriodEnd: Date.now() + DAY,
          createdAt: Date.now(),
          updatedAt: Date.now(),
        });
        return userId;
      });

      const eligibility = await t
        .withIdentity({ subject: userId as string })
        .query(api.billing.getCheckoutEligibility, { planCode: 'pro_3m_150' });

      expect(eligibility).toMatchObject({ allowed: false, activePlanCode: 'pro_monthly_4900' });
    });

    it('allows the follow-up plan once the higher plan has expired', async () => {
      const t = makeConvexTest();
      const userId = await t.run(async (ctx) => {
        const userId = await ctx.db.insert('users', { email: 'followup-after@example.com' });
        await ctx.db.insert('billingSubscriptions', {
          userId,
          planCode: 'pro_3m_150',
          status: 'active',
          expiresAt: Date.now() - 1,
          createdAt: Date.now() - 91 * DAY,
          updatedAt: Date.now() - 91 * DAY,
        });
        return userId;
      });

      const eligibility = await t
        .withIdentity({ subject: userId as string })
        .query(api.billing.getCheckoutEligibility, { planCode: 'followup_monthly_1999' });

      expect(eligibility.allowed).toBe(true);
    });
  });

  describe('events keep what they do not carry (B-01)', () => {
    it('keeps the stored period and checkout when a payment-failed event updates the status', async () => {
      const t = makeConvexTest();
      const userId = await seedCustomer(t, 'cus_keep');
      const periodEnd = Date.now() + 20 * DAY;
      const subId = await t.run((ctx) =>
        ctx.db.insert('billingSubscriptions', {
          userId,
          planCode: 'followup_monthly_1999',
          status: 'active',
          stripeSubscriptionId: 'sub_keep',
          stripeCheckoutSessionId: 'cs_keep',
          currentPeriodStart: Date.now() - 10 * DAY,
          currentPeriodEnd: periodEnd,
          cancelAtPeriodEnd: false,
          createdAt: Date.now() - 40 * DAY,
          updatedAt: Date.now(),
        }),
      );

      await t.mutation(api.billing.processStripeWebhook, {
        bridgeSecret: BRIDGE_SECRET,
        stripeEventId: 'evt_keep_failed',
        type: 'invoice.payment_failed',
        createdAt: Date.now(),
        stripeCustomerId: 'cus_keep',
        stripeSubscriptionId: 'sub_keep',
        status: 'past_due',
      });

      const sub = await t.run((ctx) => ctx.db.get(subId));
      expect(sub).toMatchObject({
        status: 'past_due',
        stripeCheckoutSessionId: 'cs_keep',
        currentPeriodEnd: periodEnd,
        cancelAtPeriodEnd: false,
      });
    });
  });

  describe('one-off expiry never moves later (B-10)', () => {
    it('keeps the earlier expiry when the same checkout is processed again', async () => {
      const t = makeConvexTest();
      const userId = await seedCustomer(t, 'cus_retry');
      const firstEnd = Date.now() + 90 * DAY;

      await t.mutation(api.billing.processStripeWebhook, {
        bridgeSecret: BRIDGE_SECRET,
        stripeEventId: 'verify_cs_retry',
        type: 'checkout.session.completed',
        createdAt: Date.now(),
        stripeCustomerId: 'cus_retry',
        stripeCheckoutSessionId: 'cs_retry',
        planCode: 'pro_3m_150',
        status: 'active',
        currentPeriodEnd: firstEnd,
      });
      await t.mutation(api.billing.processStripeWebhook, {
        bridgeSecret: BRIDGE_SECRET,
        stripeEventId: 'evt_retry_late',
        type: 'checkout.session.completed',
        createdAt: Date.now() + 1_000,
        stripeCustomerId: 'cus_retry',
        stripeCheckoutSessionId: 'cs_retry',
        planCode: 'pro_3m_150',
        status: 'active',
        currentPeriodEnd: firstEnd + 3 * DAY,
      });

      const subs = await t.run((ctx) =>
        ctx.db
          .query('billingSubscriptions')
          .withIndex('by_user', (q) => q.eq('userId', userId))
          .collect(),
      );
      expect(subs).toHaveLength(1);
      expect(subs[0].expiresAt).toBe(firstEnd);
      expect(subs[0].currentPeriodEnd).toBe(firstEnd);
    });
  });

  describe('subscription events with no plan code (B-11)', () => {
    it('applies the status to the existing legacy row', async () => {
      const t = makeConvexTest();
      const userId = await seedCustomer(t, 'cus_legacy');
      const subId = await t.run((ctx) =>
        ctx.db.insert('billingSubscriptions', {
          userId,
          planCode: 'basic_monthly_19',
          status: 'active',
          stripeSubscriptionId: 'sub_legacy',
          createdAt: Date.now(),
          updatedAt: Date.now(),
        }),
      );

      const result = await t.mutation(api.billing.processStripeWebhook, {
        bridgeSecret: BRIDGE_SECRET,
        stripeEventId: 'evt_legacy_deleted',
        type: 'customer.subscription.deleted',
        createdAt: Date.now(),
        stripeCustomerId: 'cus_legacy',
        stripeSubscriptionId: 'sub_legacy',
        status: 'canceled',
      });

      expect(result.status).toBe('processed');
      const sub = await t.run((ctx) => ctx.db.get(subId));
      expect(sub).toMatchObject({ planCode: 'basic_monthly_19', status: 'canceled' });
    });

    it('acknowledges an unknown subscription it cannot map to any row', async () => {
      const t = makeConvexTest();
      vi.spyOn(console, 'warn').mockImplementation(() => {});
      await seedCustomer(t, 'cus_unknown_sub');

      const result = await t.mutation(api.billing.processStripeWebhook, {
        bridgeSecret: BRIDGE_SECRET,
        stripeEventId: 'evt_unknown_sub',
        type: 'customer.subscription.updated',
        createdAt: Date.now(),
        stripeCustomerId: 'cus_unknown_sub',
        stripeSubscriptionId: 'sub_never_seen',
        status: 'active',
      });

      expect(result.status).toBe('processed');
      const subs = await t.run((ctx) => ctx.db.query('billingSubscriptions').collect());
      expect(subs).toHaveLength(0);
    });
  });

  describe('same-second ordering (B-12)', () => {
    it('never re-activates a canceled plan from an event in the same second', async () => {
      const t = makeConvexTest();
      vi.spyOn(console, 'warn').mockImplementation(() => {});
      const userId = await seedCustomer(t, 'cus_same_second');
      const subId = await t.run((ctx) =>
        ctx.db.insert('billingSubscriptions', {
          userId,
          planCode: 'pro_monthly_4900',
          status: 'canceled',
          stripeSubscriptionId: 'sub_same_second',
          lastStripeEventAt: 2_000_000,
          createdAt: Date.now(),
          updatedAt: Date.now(),
        }),
      );

      await t.mutation(api.billing.processStripeWebhook, {
        bridgeSecret: BRIDGE_SECRET,
        stripeEventId: 'evt_same_second_update',
        type: 'customer.subscription.updated',
        createdAt: 2_000_000,
        stripeCustomerId: 'cus_same_second',
        stripeSubscriptionId: 'sub_same_second',
        planCode: 'pro_monthly_4900',
        status: 'active',
      });

      const sub = await t.run((ctx) => ctx.db.get(subId));
      expect(sub?.status).toBe('canceled');
    });
  });

  describe('coaching Payment Link sales (B-08)', () => {
    it('records an auditable event linked to the buyer, idempotent by Stripe event', async () => {
      const t = makeConvexTest();
      const userId = await t.run((ctx) => ctx.db.insert('users', { email: 'coach-buyer@test.com' }));
      vi.spyOn(console, 'warn').mockImplementation(() => {});
      const args = {
        bridgeSecret: BRIDGE_SECRET,
        stripeEventId: 'evt_coaching_1',
        type: 'checkout.session.completed',
        createdAt: 1_700_000_000_000,
        stripeCheckoutSessionId: 'cs_coaching_1',
        clientReferenceId: userId as string,
      };

      await t.mutation(api.billing.recordPaymentLinkSale, args);
      await t.mutation(api.billing.recordPaymentLinkSale, args);

      const events = await t.run((ctx) =>
        ctx.db
          .query('billingEvents')
          .withIndex('by_stripeEventId', (q) => q.eq('stripeEventId', 'evt_coaching_1'))
          .collect(),
      );
      expect(events).toHaveLength(1);
      expect(events[0]).toMatchObject({
        type: 'checkout.session.completed',
        status: 'processed',
        userId,
        stripeCheckoutSessionId: 'cs_coaching_1',
      });
      const subs = await t.run((ctx) => ctx.db.query('billingSubscriptions').collect());
      expect(subs).toHaveLength(0);
    });

    it('records the sale without a user when the reference is not a known user', async () => {
      const t = makeConvexTest();
      await t.mutation(api.billing.recordPaymentLinkSale, {
        bridgeSecret: BRIDGE_SECRET,
        stripeEventId: 'evt_coaching_anon',
        type: 'checkout.session.completed',
        createdAt: 1_700_000_000_000,
        stripeCheckoutSessionId: 'cs_coaching_anon',
        clientReferenceId: 'not-a-user-id',
      });

      const events = await t.run((ctx) => ctx.db.query('billingEvents').collect());
      expect(events).toHaveLength(1);
      expect(events[0].userId).toBeUndefined();
    });

    it('prefers the buyer behind the Stripe customer over a reference typed into the link', async () => {
      const t = makeConvexTest();
      const buyerId = await seedCustomer(t, 'cus_real_buyer');
      const otherId = await t.run((ctx) => ctx.db.insert('users', { email: 'someone-else@test.com' }));

      await t.mutation(api.billing.recordPaymentLinkSale, {
        bridgeSecret: BRIDGE_SECRET,
        stripeEventId: 'evt_coaching_spoof',
        type: 'checkout.session.completed',
        createdAt: 1,
        stripeCheckoutSessionId: 'cs_coaching_spoof',
        clientReferenceId: otherId as string,
        stripeCustomerId: 'cus_real_buyer',
      });

      const events = await t.run((ctx) => ctx.db.query('billingEvents').collect());
      expect(events[0].userId).toBe(buyerId);
    });

    it('requires the bridge secret', async () => {
      const t = makeConvexTest();
      await expect(
        t.mutation(api.billing.recordPaymentLinkSale, {
          bridgeSecret: 'wrong',
          stripeEventId: 'evt_coaching_forged',
          type: 'checkout.session.completed',
          createdAt: 1,
          stripeCheckoutSessionId: 'cs_forged',
        }),
      ).rejects.toThrow();
    });
  });
});
