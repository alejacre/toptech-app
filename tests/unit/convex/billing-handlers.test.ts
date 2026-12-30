// @vitest-environment node
/**
 * Handler-level tests for convex/billing.ts. Unlike the pure-logic tests
 * in billing.test.ts, these exercise the full Convex mutation end-to-end
 * against a real mock backend via convex-test.
 *
 * The processStripeWebhook mutation is THE most security-critical handler
 * in the app: it's what converts a Stripe event into premium access.
 * Bugs here mean either (a) paying customers don't get what they paid for
 * or (b) non-paying users get free premium.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { api, internal } from '../../../convex/_generated/api';
import { makeConvexTest, TEST_BRIDGE_SECRET as BRIDGE_SECRET, type ConvexTestHarness } from '../_convex-test-setup';
import type { Id } from '../../../convex/_generated/dataModel';

// processStripeWebhook now fails CLOSED: it refuses to run unless the bridge
// secret is configured AND matches. These handler tests therefore set the
// secret and pass it on every call; the dedicated "bridge auth" block below
// asserts the fail-closed behaviour itself.

describe('processStripeWebhook', () => {
  beforeEach(() => {
    process.env.STRIPE_WEBHOOK_BRIDGE_SECRET = BRIDGE_SECRET;
  });
  afterEach(() => {
    delete process.env.STRIPE_WEBHOOK_BRIDGE_SECRET;
  });
  describe('idempotency', () => {
    it('returns { duplicate: true } when the event was already processed', async () => {
      const t = makeConvexTest();

      // Seed an already-processed event
      await t.run(async (ctx) => {
        await ctx.db.insert('billingEvents', {
          stripeEventId: 'evt_already_processed',
          type: 'checkout.session.completed',
          status: 'processed',
          createdAt: Date.now(),
          processedAt: Date.now(),
        });
      });

      const result = await t.mutation(api.billing.processStripeWebhook, {
        bridgeSecret: BRIDGE_SECRET,
        stripeEventId: 'evt_already_processed',
        type: 'checkout.session.completed',
        createdAt: Date.now(),
      });

      expect(result).toEqual({ duplicate: true, status: 'processed' });
    });

    it('allows reprocessing when the event previously failed', async () => {
      const t = makeConvexTest();
      const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});

      await t.run(async (ctx) => {
        await ctx.db.insert('billingEvents', {
          stripeEventId: 'evt_retry',
          type: 'checkout.session.completed',
          status: 'failed',
          createdAt: Date.now(),
          processedAt: Date.now(),
          error: 'earlier failure',
        });
      });

      // Retry with no customer id → still fails, but not deduped
      const result = await t.mutation(api.billing.processStripeWebhook, {
        bridgeSecret: BRIDGE_SECRET,
        stripeEventId: 'evt_retry',
        type: 'checkout.session.completed',
        createdAt: Date.now(),
      });

      expect(result.duplicate).toBe(false);
      consoleError.mockRestore();
    });

    it('rolls back every write when processing throws, and records the failure apart', async () => {
      const t = makeConvexTest();
      const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});
      await t.run(async (ctx) => {
        const userId = await ctx.db.insert('users', { email: 'throws@test.com' });
        await ctx.db.insert('stripeCustomers', {
          userId,
          stripeCustomerId: 'cus_throws',
          email: 'throws@test.com',
          createdAt: Date.now(),
          updatedAt: Date.now(),
        });
      });
      const event = {
        stripeEventId: 'evt_throws',
        type: 'invoice.payment_failed',
        createdAt: Date.now(),
        rawPayload: '{}',
      };

      // No plan code and no row to apply it to: syncBillingSubscription throws.
      await expect(
        t.mutation(api.billing.processStripeWebhook, {
          bridgeSecret: BRIDGE_SECRET,
          ...event,
          stripeCustomerId: 'cus_throws',
          stripeSubscriptionId: 'sub_unknown',
          status: 'past_due',
        }),
      ).rejects.toThrow(/no planCode and no existing subscription/);
      const findEvent = () =>
        t.run((ctx) =>
          ctx.db
            .query('billingEvents')
            .withIndex('by_stripeEventId', (q) => q.eq('stripeEventId', 'evt_throws'))
            .first(),
        );
      expect(await findEvent()).toBeNull();

      await t.mutation(api.billing.recordStripeEventFailure, { bridgeSecret: BRIDGE_SECRET, ...event, error: 'boom' });
      expect(await findEvent()).toMatchObject({ status: 'failed', error: 'boom', rawPayload: '{}' });
      consoleError.mockRestore();
    });

    it('never marks a processed event failed, and requires the bridge secret', async () => {
      const t = makeConvexTest();
      await t.run((ctx) =>
        ctx.db.insert('billingEvents', {
          stripeEventId: 'evt_done',
          type: 'checkout.session.completed',
          status: 'processed',
          createdAt: Date.now(),
          processedAt: Date.now(),
        }),
      );
      const failure = { stripeEventId: 'evt_done', type: 'checkout.session.completed', createdAt: 0, error: 'late' };

      await t.mutation(api.billing.recordStripeEventFailure, { bridgeSecret: BRIDGE_SECRET, ...failure });
      await expect(t.mutation(api.billing.recordStripeEventFailure, failure)).rejects.toThrow(
        /Unauthorized server-bridge call/,
      );
      const stored = await t.run((ctx) =>
        ctx.db
          .query('billingEvents')
          .withIndex('by_stripeEventId', (q) => q.eq('stripeEventId', 'evt_done'))
          .first(),
      );
      expect(stored).toMatchObject({ status: 'processed' });
      expect(stored?.error).toBeUndefined();
    });
    it('keeps the specific error of an event already recorded as failed', async () => {
      const t = makeConvexTest();
      await t.run((ctx) =>
        ctx.db.insert('billingEvents', {
          stripeEventId: 'evt_orphan_known',
          type: 'checkout.session.completed',
          status: 'failed',
          error: 'stripeCustomer not found for ID: cus_x',
          createdAt: Date.now(),
          processedAt: Date.now(),
        }),
      );

      await t.mutation(api.billing.recordStripeEventFailure, {
        bridgeSecret: BRIDGE_SECRET,
        stripeEventId: 'evt_orphan_known',
        type: 'checkout.session.completed',
        createdAt: 0,
        rawPayload: '{}',
        error: 'Convex did not confirm Stripe event persistence',
      });

      const stored = await t.run((ctx) =>
        ctx.db
          .query('billingEvents')
          .withIndex('by_stripeEventId', (q) => q.eq('stripeEventId', 'evt_orphan_known'))
          .first(),
      );
      expect(stored).toMatchObject({
        status: 'failed',
        error: 'stripeCustomer not found for ID: cus_x',
        rawPayload: '{}',
      });
    });
  });

  describe('user resolution', () => {
    it('fails the event when stripeCustomerId does not match any user', async () => {
      const t = makeConvexTest();
      const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});

      const result = await t.mutation(api.billing.processStripeWebhook, {
        bridgeSecret: BRIDGE_SECRET,
        stripeEventId: 'evt_orphan',
        type: 'checkout.session.completed',
        createdAt: Date.now(),
        stripeCustomerId: 'cus_does_not_exist',
      });

      expect(result).toEqual({ duplicate: false, status: 'failed' });

      // The billingEvent should be marked failed with a useful error message
      const events = await t.run((ctx) => ctx.db.query('billingEvents').collect());
      expect(events).toHaveLength(1);
      expect(events[0].status).toBe('failed');
      expect(events[0].error).toContain('stripeCustomer not found');

      consoleError.mockRestore();
    });

    it('fails when neither userId nor stripeCustomerId is resolvable', async () => {
      const t = makeConvexTest();
      const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});

      const result = await t.mutation(api.billing.processStripeWebhook, {
        bridgeSecret: BRIDGE_SECRET,
        stripeEventId: 'evt_nothing',
        type: 'invoice.payment_failed',
        createdAt: Date.now(),
      });

      expect(result.status).toBe('failed');
      consoleError.mockRestore();
    });
  });

  describe('checkout.session.completed: new subscription', () => {
    it('creates a billingSubscriptions row for a paying customer', async () => {
      const t = makeConvexTest();

      // Seed a user and their Stripe customer record
      const userId = await t.run(async (ctx) => {
        const uid = await ctx.db.insert('users', { email: 'paying@test.com' });
        await ctx.db.insert('stripeCustomers', {
          userId: uid,
          stripeCustomerId: 'cus_paying',
          email: 'paying@test.com',
          createdAt: Date.now(),
          updatedAt: Date.now(),
        });
        return uid;
      });

      const result = await t.mutation(api.billing.processStripeWebhook, {
        bridgeSecret: BRIDGE_SECRET,
        stripeEventId: 'evt_checkout_1',
        type: 'checkout.session.completed',
        createdAt: Date.now(),
        stripeCustomerId: 'cus_paying',
        stripeSubscriptionId: 'sub_paying',
        stripeCheckoutSessionId: 'cs_paying',
        status: 'active',
        planCode: 'pro_3m_150',
      });

      expect(result).toEqual({ duplicate: false, status: 'processed' });

      const subs = await t.run((ctx) =>
        ctx.db
          .query('billingSubscriptions')
          .withIndex('by_user', (q) => q.eq('userId', userId))
          .collect(),
      );
      expect(subs).toHaveLength(1);
      expect(subs[0]).toMatchObject({
        userId,
        planCode: 'pro_3m_150',
        status: 'active',
        stripeSubscriptionId: 'sub_paying',
        stripeCheckoutSessionId: 'cs_paying',
      });
      // One-off plan: expiresAt must be set
      expect(subs[0].expiresAt).toBeGreaterThan(Date.now());
    });

    it('marks the billingEvent as processed after success', async () => {
      const t = makeConvexTest();

      await t.run(async (ctx) => {
        const uid = await ctx.db.insert('users', { email: 'u@t.com' });
        await ctx.db.insert('stripeCustomers', {
          userId: uid,
          stripeCustomerId: 'cus_ok',
          email: 'u@t.com',
          createdAt: Date.now(),
          updatedAt: Date.now(),
        });
      });

      await t.mutation(api.billing.processStripeWebhook, {
        bridgeSecret: BRIDGE_SECRET,
        stripeEventId: 'evt_ok',
        type: 'checkout.session.completed',
        createdAt: Date.now(),
        stripeCustomerId: 'cus_ok',
        planCode: 'pro_3m_150',
        status: 'active',
      });

      const event = await t.run((ctx) =>
        ctx.db
          .query('billingEvents')
          .withIndex('by_stripeEventId', (q) => q.eq('stripeEventId', 'evt_ok'))
          .first(),
      );
      expect(event?.status).toBe('processed');
      expect(event?.error).toBeUndefined();
    });

    it('keeps the original one-off entitlement when a distinct checkout arrives', async () => {
      const t = makeConvexTest();
      const { userId, originalId, originalExpiry } = await t.run(async (ctx) => {
        const userId = await ctx.db.insert('users', { email: 'duplicate@test.com' });
        await ctx.db.insert('stripeCustomers', {
          userId,
          stripeCustomerId: 'cus_duplicate',
          email: 'duplicate@test.com',
          createdAt: Date.now(),
          updatedAt: Date.now(),
        });
        const originalExpiry = Date.now() + 30 * 24 * 60 * 60 * 1000;
        const originalId = await ctx.db.insert('billingSubscriptions', {
          userId,
          planCode: 'pro_3m_150',
          status: 'active',
          stripeCheckoutSessionId: 'cs_original',
          stripeCustomerId: 'cus_duplicate',
          expiresAt: originalExpiry,
          createdAt: Date.now() - 60 * 60 * 1000,
          updatedAt: Date.now() - 60 * 60 * 1000,
        });
        return { userId, originalId, originalExpiry };
      });

      const result = await t.mutation(api.billing.processStripeWebhook, {
        bridgeSecret: BRIDGE_SECRET,
        stripeEventId: 'evt_duplicate_checkout',
        type: 'checkout.session.completed',
        createdAt: Date.now(),
        stripeCustomerId: 'cus_duplicate',
        stripeCheckoutSessionId: 'cs_duplicate',
        status: 'active',
        planCode: 'pro_3m_150',
        voucherRedemption: {
          amountDiscount: 15_000,
          currency: 'eur',
          promotionCodeId: 'promo_second',
        },
      });

      expect(result).toEqual({ duplicate: false, status: 'processed', overlapPrevented: true });
      const state = await t.run(async (ctx) => ({
        subscriptions: await ctx.db
          .query('billingSubscriptions')
          .withIndex('by_user', (q) => q.eq('userId', userId))
          .collect(),
        redemptions: await ctx.db
          .query('voucherRedemptions')
          .withIndex('by_user', (q) => q.eq('userId', userId))
          .collect(),
        integrityEvent: await ctx.db
          .query('billingEvents')
          .withIndex('by_stripeEventId', (q) => q.eq('stripeEventId', 'integrity:evt_duplicate_checkout'))
          .first(),
      }));

      expect(state.subscriptions).toHaveLength(1);
      expect(state.subscriptions[0]).toMatchObject({
        _id: originalId,
        stripeCheckoutSessionId: 'cs_original',
        expiresAt: originalExpiry,
      });
      expect(state.redemptions).toHaveLength(1);
      expect(state.redemptions[0]).toMatchObject({
        stripeCheckoutSessionId: 'cs_duplicate',
        promotionCodeId: 'promo_second',
        status: 'superseded',
      });
      expect(state.redemptions[0].resolvedAt).toBeTypeOf('number');
      expect(state.integrityEvent?.status).toBe('processed');
    });

    it('grants nothing for a second full-discount voucher, even on a different plan (parallel Pro + Elite)', async () => {
      const t = makeConvexTest();
      const userId = await t.run(async (ctx) => {
        const userId = await ctx.db.insert('users', { email: 'twovouchers@test.com' });
        await ctx.db.insert('stripeCustomers', {
          userId,
          stripeCustomerId: 'cus_twovouchers',
          email: 'twovouchers@test.com',
          createdAt: Date.now(),
          updatedAt: Date.now(),
        });
        return userId;
      });
      const voucher = { amountDiscount: 15_000, currency: 'eur', promotionCodeId: 'promo_a' };

      await t.mutation(api.billing.processStripeWebhook, {
        bridgeSecret: BRIDGE_SECRET,
        stripeEventId: 'evt_voucher_pro',
        type: 'checkout.session.completed',
        createdAt: Date.now(),
        stripeCustomerId: 'cus_twovouchers',
        stripeCheckoutSessionId: 'cs_voucher_pro',
        status: 'active',
        planCode: 'pro_3m_150',
        voucherRedemption: voucher,
      });
      const second = await t.mutation(api.billing.processStripeWebhook, {
        bridgeSecret: BRIDGE_SECRET,
        stripeEventId: 'evt_voucher_elite',
        type: 'checkout.session.completed',
        createdAt: Date.now(),
        stripeCustomerId: 'cus_twovouchers',
        stripeCheckoutSessionId: 'cs_voucher_elite',
        status: 'active',
        planCode: 'elite_3m_500',
        voucherRedemption: { amountDiscount: 50_000, currency: 'eur', promotionCodeId: 'promo_b' },
      });

      expect(second).toMatchObject({ duplicate: false, status: 'processed', voucherRejected: true });
      const state = await t.run(async (ctx) => ({
        subscriptions: await ctx.db
          .query('billingSubscriptions')
          .withIndex('by_user', (q) => q.eq('userId', userId))
          .collect(),
        redemptions: await ctx.db
          .query('voucherRedemptions')
          .withIndex('by_user', (q) => q.eq('userId', userId))
          .collect(),
        integrityEvent: await ctx.db
          .query('billingEvents')
          .withIndex('by_stripeEventId', (q) => q.eq('stripeEventId', 'integrity:evt_voucher_elite'))
          .first(),
      }));

      expect(state.subscriptions.map((row) => row.planCode)).toEqual(['pro_3m_150']);
      expect(state.redemptions.map((row) => [row.stripeCheckoutSessionId, row.status])).toEqual([
        ['cs_voucher_pro', 'confirmed'],
        ['cs_voucher_elite', 'rejected'],
      ]);
      expect(state.integrityEvent?.type).toBe('billing.integrity.repeat_full_voucher');
    });

    it('cancels a follow-up row its subscription event already created when the voucher is refused', async () => {
      const t = makeConvexTest();
      const userId = await t.run(async (ctx) => {
        const userId = await ctx.db.insert('users', { email: 'followup@test.com' });
        await ctx.db.insert('stripeCustomers', {
          userId,
          stripeCustomerId: 'cus_followup',
          email: 'followup@test.com',
          createdAt: Date.now(),
          updatedAt: Date.now(),
        });
        await ctx.db.insert('voucherRedemptions', {
          userId,
          planCode: 'pro_3m_150',
          stripeEventId: 'evt_first',
          stripeCheckoutSessionId: 'cs_first',
          amountDiscount: 15_000,
          status: 'confirmed',
          redeemedAt: Date.now() - 1000,
        });
        return userId;
      });
      // customer.subscription.created usually lands before the checkout event.
      await t.mutation(api.billing.processStripeWebhook, {
        bridgeSecret: BRIDGE_SECRET,
        stripeEventId: 'evt_sub_created',
        type: 'customer.subscription.created',
        createdAt: Date.now(),
        stripeCustomerId: 'cus_followup',
        stripeSubscriptionId: 'sub_followup',
        status: 'active',
        planCode: 'followup_monthly_1999',
      });

      const result = await t.mutation(api.billing.processStripeWebhook, {
        bridgeSecret: BRIDGE_SECRET,
        stripeEventId: 'evt_followup_checkout',
        type: 'checkout.session.completed',
        createdAt: Date.now(),
        stripeCustomerId: 'cus_followup',
        stripeSubscriptionId: 'sub_followup',
        stripeCheckoutSessionId: 'cs_followup',
        status: 'active',
        planCode: 'followup_monthly_1999',
        voucherRedemption: { amountDiscount: 1_999, currency: 'eur' },
      });

      expect(result).toMatchObject({ voucherRejected: true });
      const rows = await t.run((ctx) =>
        ctx.db
          .query('billingSubscriptions')
          .withIndex('by_user', (q) => q.eq('userId', userId))
          .collect(),
      );
      expect(rows.map((row) => [row.planCode, row.status])).toEqual([['followup_monthly_1999', 'canceled']]);
    });

    async function seedRefusedFollowupVoucher(t: ConvexTestHarness) {
      const userId = await t.run(async (ctx) => {
        const userId = await ctx.db.insert('users', { email: 'refused@test.com' });
        await ctx.db.insert('stripeCustomers', {
          userId,
          stripeCustomerId: 'cus_refused',
          email: 'refused@test.com',
          createdAt: Date.now(),
          updatedAt: Date.now(),
        });
        await ctx.db.insert('voucherRedemptions', {
          userId,
          planCode: 'pro_3m_150',
          stripeEventId: 'evt_first_voucher',
          stripeCheckoutSessionId: 'cs_first_voucher',
          amountDiscount: 15_000,
          status: 'confirmed',
          redeemedAt: Date.now() - 1000,
        });
        return userId;
      });
      const checkout = {
        bridgeSecret: BRIDGE_SECRET,
        stripeEventId: 'evt_refused_checkout',
        type: 'checkout.session.completed',
        createdAt: Date.now(),
        stripeCustomerId: 'cus_refused',
        stripeSubscriptionId: 'sub_refused',
        stripeCheckoutSessionId: 'cs_refused',
        status: 'active' as const,
        planCode: 'followup_monthly_1999' as const,
        voucherRedemption: { amountDiscount: 1_999, currency: 'eur' },
      };
      const first = await t.mutation(api.billing.processStripeWebhook, checkout);
      return { userId, checkout, first };
    }

    it('never grants a later subscription event for the subscription of a refused voucher', async () => {
      const t = makeConvexTest();
      const { userId, first } = await seedRefusedFollowupVoucher(t);
      expect(first).toMatchObject({ voucherRejected: true });

      // The Stripe cancel failed, so the subscription lives on: its created
      // event lands late and a renewal follows.
      for (const [stripeEventId, offset] of [
        ['evt_refused_sub_created', 1_000],
        ['evt_refused_sub_renewed', 31 * 24 * 60 * 60 * 1000],
      ] as const) {
        await t.mutation(api.billing.processStripeWebhook, {
          bridgeSecret: BRIDGE_SECRET,
          stripeEventId,
          type: 'customer.subscription.updated',
          createdAt: Date.now() + offset,
          stripeCustomerId: 'cus_refused',
          stripeSubscriptionId: 'sub_refused',
          status: 'active',
          planCode: 'followup_monthly_1999',
        });
      }

      const rows = await t.run((ctx) =>
        ctx.db
          .query('billingSubscriptions')
          .withIndex('by_user', (q) => q.eq('userId', userId))
          .collect(),
      );
      expect(rows.filter((row) => row.status === 'active')).toEqual([]);
    });

    it('keeps a refused voucher subscription canceled when a later event carries no plan code', async () => {
      const t = makeConvexTest();
      const { userId } = await seedRefusedFollowupVoucher(t);
      await t.run(async (ctx) => {
        await ctx.db.insert('billingSubscriptions', {
          userId,
          planCode: 'followup_monthly_1999',
          status: 'canceled',
          stripeSubscriptionId: 'sub_refused',
          createdAt: Date.now(),
          updatedAt: Date.now(),
        });
      });

      await t.mutation(api.billing.processStripeWebhook, {
        bridgeSecret: BRIDGE_SECRET,
        stripeEventId: 'evt_refused_legacy_update',
        type: 'customer.subscription.updated',
        createdAt: Date.now() + 1_000,
        stripeCustomerId: 'cus_refused',
        stripeSubscriptionId: 'sub_refused',
        status: 'active',
      });

      const rows = await t.run((ctx) =>
        ctx.db
          .query('billingSubscriptions')
          .withIndex('by_stripeSubscriptionId', (q) => q.eq('stripeSubscriptionId', 'sub_refused'))
          .collect(),
      );
      expect(rows.map((row) => row.status)).toEqual(['canceled']);
    });

    it('reports the refused voucher again on a replay, so the route retries the Stripe cancel', async () => {
      const t = makeConvexTest();
      const { checkout } = await seedRefusedFollowupVoucher(t);

      const replay = await t.mutation(api.billing.processStripeWebhook, checkout);

      expect(replay).toEqual({ duplicate: true, status: 'processed', voucherRejected: true });
    });
  });

  describe('subscription updates', () => {
    it('updates an existing subscription by stripeSubscriptionId', async () => {
      const t = makeConvexTest();

      const { userId, subId } = await t.run(async (ctx) => {
        const uid = await ctx.db.insert('users', { email: 'existing@test.com' });
        await ctx.db.insert('stripeCustomers', {
          userId: uid,
          stripeCustomerId: 'cus_existing',
          email: 'existing@test.com',
          createdAt: Date.now(),
          updatedAt: Date.now(),
        });
        const sid = await ctx.db.insert('billingSubscriptions', {
          userId: uid,
          planCode: 'pro_monthly_4900',
          status: 'active',
          stripeSubscriptionId: 'sub_existing',
          stripeCustomerId: 'cus_existing',
          createdAt: Date.now(),
          updatedAt: Date.now(),
        });
        return { userId: uid, subId: sid };
      });

      // Simulate customer.subscription.updated flipping to past_due
      await t.mutation(api.billing.processStripeWebhook, {
        bridgeSecret: BRIDGE_SECRET,
        stripeEventId: 'evt_past_due',
        type: 'customer.subscription.updated',
        createdAt: Date.now(),
        stripeCustomerId: 'cus_existing',
        stripeSubscriptionId: 'sub_existing',
        status: 'past_due',
        planCode: 'pro_monthly_4900',
      });

      const sub = await t.run((ctx) => ctx.db.get(subId as Id<'billingSubscriptions'>));
      expect(sub?.status).toBe('past_due');
      expect(sub?.userId).toBe(userId);
    });

    it('preserves existing planCode when event omits it (e.g. invoice.payment_failed)', async () => {
      const t = makeConvexTest();

      const subId = await t.run(async (ctx) => {
        const uid = await ctx.db.insert('users', { email: 'payer@t.com' });
        await ctx.db.insert('stripeCustomers', {
          userId: uid,
          stripeCustomerId: 'cus_payer',
          email: 'payer@t.com',
          createdAt: Date.now(),
          updatedAt: Date.now(),
        });
        return ctx.db.insert('billingSubscriptions', {
          userId: uid,
          planCode: 'elite_6m_1500',
          status: 'active',
          stripeSubscriptionId: 'sub_payer',
          stripeCustomerId: 'cus_payer',
          createdAt: Date.now(),
          updatedAt: Date.now(),
        });
      });

      // invoice.payment_failed normally doesn't include a planCode
      await t.mutation(api.billing.processStripeWebhook, {
        bridgeSecret: BRIDGE_SECRET,
        stripeEventId: 'evt_fail',
        type: 'invoice.payment_failed',
        createdAt: Date.now(),
        stripeCustomerId: 'cus_payer',
        stripeSubscriptionId: 'sub_payer',
        status: 'past_due',
      });

      const sub = await t.run((ctx) => ctx.db.get(subId as Id<'billingSubscriptions'>));
      expect(sub?.status).toBe('past_due');
      // Critical: we must not lose the plan code just because the event didn't have one
      expect(sub?.planCode).toBe('elite_6m_1500');
    });
  });

  describe('refund and dispute revocation', () => {
    async function seedOneOff(t: ConvexTestHarness) {
      return t.run(async (ctx) => {
        const userId = await ctx.db.insert('users', { email: 'refund@test.com' });
        await ctx.db.insert('stripeCustomers', {
          userId,
          stripeCustomerId: 'cus_refund',
          email: 'refund@test.com',
          createdAt: Date.now(),
          updatedAt: Date.now(),
        });
        const subId = await ctx.db.insert('billingSubscriptions', {
          userId,
          planCode: 'pro_3m_150',
          status: 'active',
          stripeCheckoutSessionId: 'cs_paid',
          stripeCustomerId: 'cus_refund',
          expiresAt: Date.now() + 90 * 24 * 60 * 60 * 1000,
          createdAt: Date.now(),
          updatedAt: Date.now(),
        });
        return { userId, subId };
      });
    }

    it('cancels the one-off plan bought with the refunded checkout session', async () => {
      const t = makeConvexTest();
      const { userId, subId } = await seedOneOff(t);

      const result = await t.mutation(api.billing.processStripeWebhook, {
        bridgeSecret: BRIDGE_SECRET,
        stripeEventId: 'evt_refunded',
        type: 'charge.refunded',
        createdAt: Date.now(),
        stripeCustomerId: 'cus_refund',
        stripeCheckoutSessionId: 'cs_paid',
        status: 'canceled',
      });

      expect(result).toEqual({ duplicate: false, status: 'processed' });
      const sub = await t.run((ctx) => ctx.db.get(subId));
      expect(sub?.status).toBe('canceled');
      const entitlements = await t
        .withIdentity({ subject: `${userId}|session` })
        .query(api.billing.getMyEntitlements, {});
      expect(entitlements.planCode).toBe('free');
    });

    it('records a refund for a checkout that never granted a plan without touching the active plan', async () => {
      const t = makeConvexTest();
      const { subId } = await seedOneOff(t);

      const result = await t.mutation(api.billing.processStripeWebhook, {
        bridgeSecret: BRIDGE_SECRET,
        stripeEventId: 'evt_refund_duplicate_checkout',
        type: 'charge.refunded',
        createdAt: Date.now(),
        stripeCustomerId: 'cus_refund',
        stripeCheckoutSessionId: 'cs_duplicate_never_granted',
        status: 'canceled',
      });

      expect(result).toEqual({ duplicate: false, status: 'processed' });
      const sub = await t.run((ctx) => ctx.db.get(subId));
      expect(sub?.status).toBe('active');
    });

    async function seedCustomerOnly(t: ConvexTestHarness) {
      return t.run(async (ctx) => {
        const userId = await ctx.db.insert('users', { email: 'early-refund@test.com' });
        await ctx.db.insert('stripeCustomers', {
          userId,
          stripeCustomerId: 'cus_early',
          email: 'early-refund@test.com',
          createdAt: Date.now(),
          updatedAt: Date.now(),
        });
        return userId;
      });
    }

    async function entitlementsOf(t: ConvexTestHarness, userId: Id<'users'>) {
      return t.withIdentity({ subject: `${userId}|session` }).query(api.billing.getMyEntitlements, {});
    }

    it('grants no plan when the checkout event arrives after its refund', async () => {
      const t = makeConvexTest();
      const consoleWarn = vi.spyOn(console, 'warn').mockImplementation(() => {});
      const userId = await seedCustomerOnly(t);

      await t.mutation(api.billing.processStripeWebhook, {
        bridgeSecret: BRIDGE_SECRET,
        stripeEventId: 'evt_refund_first',
        type: 'charge.refunded',
        createdAt: Date.now(),
        stripeCustomerId: 'cus_early',
        stripeCheckoutSessionId: 'cs_refunded_first',
        stripePaymentIntentId: 'pi_refunded_first',
        status: 'canceled',
      });
      const result = await t.mutation(api.billing.processStripeWebhook, {
        bridgeSecret: BRIDGE_SECRET,
        stripeEventId: 'evt_checkout_late',
        type: 'checkout.session.completed',
        createdAt: Date.now(),
        stripeCustomerId: 'cus_early',
        stripeCheckoutSessionId: 'cs_refunded_first',
        stripePaymentIntentId: 'pi_refunded_first',
        planCode: 'pro_3m_150',
        status: 'active',
        currentPeriodEnd: Date.now() + 90 * 24 * 60 * 60 * 1000,
      });

      expect(result.status).toBe('processed');
      expect((await entitlementsOf(t, userId)).planCode).toBe('free');
      // Nothing was granted, so the funnel does not count a purchase either.
      const funnel = await t.run((ctx) => ctx.db.query('funnelPurchaseMarks').collect());
      expect(funnel).toHaveLength(0);
      consoleWarn.mockRestore();
    });

    it('grants no plan when only the payment intent of a disputed payment matches', async () => {
      const t = makeConvexTest();
      const consoleWarn = vi.spyOn(console, 'warn').mockImplementation(() => {});
      const userId = await seedCustomerOnly(t);

      await t.mutation(api.billing.processStripeWebhook, {
        bridgeSecret: BRIDGE_SECRET,
        stripeEventId: 'evt_dispute_first',
        type: 'charge.dispute.created',
        createdAt: Date.now(),
        stripeCustomerId: 'cus_early',
        stripePaymentIntentId: 'pi_disputed_first',
        stripeDisputeId: 'dp_first',
        disputeAction: 'pause',
      });
      await t.mutation(api.billing.processStripeWebhook, {
        bridgeSecret: BRIDGE_SECRET,
        stripeEventId: 'evt_checkout_after_dispute',
        type: 'checkout.session.completed',
        createdAt: Date.now(),
        stripeCustomerId: 'cus_early',
        stripeCheckoutSessionId: 'cs_other_id',
        stripePaymentIntentId: 'pi_disputed_first',
        planCode: 'pro_3m_150',
        status: 'active',
        currentPeriodEnd: Date.now() + 90 * 24 * 60 * 60 * 1000,
      });

      expect((await entitlementsOf(t, userId)).planCode).toBe('free');
      consoleWarn.mockRestore();
    });

    it('still grants an unrelated checkout of the same user after a refund mark', async () => {
      const t = makeConvexTest();
      const userId = await seedCustomerOnly(t);

      await t.mutation(api.billing.processStripeWebhook, {
        bridgeSecret: BRIDGE_SECRET,
        stripeEventId: 'evt_refund_other',
        type: 'charge.refunded',
        createdAt: Date.now(),
        stripeCustomerId: 'cus_early',
        stripeCheckoutSessionId: 'cs_refunded_other',
        stripePaymentIntentId: 'pi_refunded_other',
        status: 'canceled',
      });
      await t.mutation(api.billing.processStripeWebhook, {
        bridgeSecret: BRIDGE_SECRET,
        stripeEventId: 'evt_checkout_new',
        type: 'checkout.session.completed',
        createdAt: Date.now(),
        stripeCustomerId: 'cus_early',
        stripeCheckoutSessionId: 'cs_new_paid',
        stripePaymentIntentId: 'pi_new_paid',
        planCode: 'pro_3m_150',
        status: 'active',
        currentPeriodEnd: Date.now() + 90 * 24 * 60 * 60 * 1000,
      });

      expect((await entitlementsOf(t, userId)).planCode).toBe('pro_3m_150');
    });
  });

  describe('dispute pause, restore and finalize', () => {
    const DAY = 24 * 60 * 60 * 1000;
    const EXPIRES_AT = Date.now() + 80 * DAY;
    const PERIOD_START = Date.now() - 10 * DAY;
    const PERIOD_END = Date.now() + 20 * DAY;

    async function seed(t: ConvexTestHarness, kind: 'oneOff' | 'subscription') {
      return t.run(async (ctx) => {
        const userId = await ctx.db.insert('users', { email: `dispute-${kind}@test.com` });
        await ctx.db.insert('stripeCustomers', {
          userId,
          stripeCustomerId: 'cus_dispute',
          email: `dispute-${kind}@test.com`,
          createdAt: Date.now(),
          updatedAt: Date.now(),
        });
        const subId = await ctx.db.insert(
          'billingSubscriptions',
          kind === 'oneOff'
            ? {
                userId,
                planCode: 'pro_3m_150',
                status: 'active',
                stripeCheckoutSessionId: 'cs_disputed',
                stripeCustomerId: 'cus_dispute',
                expiresAt: EXPIRES_AT,
                lastStripeEventAt: Date.now() - DAY,
                createdAt: Date.now() - 10 * DAY,
                updatedAt: Date.now(),
              }
            : {
                userId,
                planCode: 'followup_monthly_1999',
                status: 'active',
                stripeSubscriptionId: 'sub_disputed',
                stripeCheckoutSessionId: 'cs_sub_disputed',
                stripeCustomerId: 'cus_dispute',
                currentPeriodStart: PERIOD_START,
                currentPeriodEnd: PERIOD_END,
                expiresAt: PERIOD_END,
                cancelAtPeriodEnd: false,
                lastStripeEventAt: Date.now() - DAY,
                createdAt: Date.now() - 10 * DAY,
                updatedAt: Date.now(),
              },
        );
        return { userId, subId };
      });
    }

    function disputeEvent(
      id: string,
      disputeAction: 'pause' | 'restore' | 'finalize',
      keys: { stripeCheckoutSessionId?: string; stripeSubscriptionId?: string },
      offsetMs = 0,
    ) {
      return {
        bridgeSecret: BRIDGE_SECRET,
        stripeEventId: id,
        type: disputeAction === 'pause' ? 'charge.dispute.created' : 'charge.dispute.closed',
        createdAt: Date.now() + offsetMs,
        stripeCustomerId: 'cus_dispute',
        stripeDisputeId: 'dp_real',
        disputeAction,
        ...keys,
      };
    }

    async function planOf(t: ConvexTestHarness, userId: Id<'users'>) {
      const entitlements = await t
        .withIdentity({ subject: `${userId}|session` })
        .query(api.billing.getMyEntitlements, {});
      return entitlements.planCode;
    }

    it('pauses a one-off plan and restores the identical expiry when the dispute is won', async () => {
      const t = makeConvexTest();
      const { userId, subId } = await seed(t, 'oneOff');
      const before = await t.run((ctx) => ctx.db.get(subId));

      await t.mutation(
        api.billing.processStripeWebhook,
        disputeEvent('evt_dp_pause', 'pause', { stripeCheckoutSessionId: 'cs_disputed' }),
      );
      expect(await planOf(t, userId)).toBe('free');

      await t.mutation(
        api.billing.processStripeWebhook,
        disputeEvent('evt_dp_won', 'restore', { stripeCheckoutSessionId: 'cs_disputed' }, 1000),
      );
      const after = await t.run((ctx) => ctx.db.get(subId));
      expect(await planOf(t, userId)).toBe('pro_3m_150');
      expect(after?.status).toBe('active');
      expect(after?.expiresAt).toBe(before?.expiresAt);
      expect(after?.disputeHold).toBeUndefined();
    });

    it('restores the identical period of a paused subscription when the dispute is won', async () => {
      const t = makeConvexTest();
      const { userId, subId } = await seed(t, 'subscription');

      await t.mutation(
        api.billing.processStripeWebhook,
        disputeEvent('evt_sub_pause', 'pause', { stripeSubscriptionId: 'sub_disputed' }),
      );
      expect(await planOf(t, userId)).toBe('free');

      await t.mutation(
        api.billing.processStripeWebhook,
        disputeEvent('evt_sub_won', 'restore', { stripeSubscriptionId: 'sub_disputed' }, 1000),
      );
      const after = await t.run((ctx) => ctx.db.get(subId));
      expect(await planOf(t, userId)).toBe('followup_monthly_1999');
      expect(after).toMatchObject({
        status: 'active',
        currentPeriodStart: PERIOD_START,
        currentPeriodEnd: PERIOD_END,
        expiresAt: PERIOD_END,
        cancelAtPeriodEnd: false,
      });
    });

    it('keeps a paused subscription paused when Stripe still reports it active', async () => {
      const t = makeConvexTest();
      const { userId } = await seed(t, 'subscription');

      await t.mutation(
        api.billing.processStripeWebhook,
        disputeEvent('evt_sub_pause2', 'pause', { stripeSubscriptionId: 'sub_disputed' }),
      );
      await t.mutation(api.billing.processStripeWebhook, {
        bridgeSecret: BRIDGE_SECRET,
        stripeEventId: 'evt_sub_updated_during_dispute',
        type: 'customer.subscription.updated',
        createdAt: Date.now() + 500,
        stripeCustomerId: 'cus_dispute',
        stripeSubscriptionId: 'sub_disputed',
        planCode: 'followup_monthly_1999',
        status: 'active',
        currentPeriodStart: PERIOD_START,
        currentPeriodEnd: PERIOD_END,
        cancelAtPeriodEnd: false,
      });

      expect(await planOf(t, userId)).toBe('free');
    });

    it('finalizes the revoke when the dispute is lost and never restores it afterwards', async () => {
      const t = makeConvexTest();
      const { userId, subId } = await seed(t, 'oneOff');

      await t.mutation(
        api.billing.processStripeWebhook,
        disputeEvent('evt_lost_pause', 'pause', { stripeCheckoutSessionId: 'cs_disputed' }),
      );
      await t.mutation(
        api.billing.processStripeWebhook,
        disputeEvent('evt_lost', 'finalize', { stripeCheckoutSessionId: 'cs_disputed' }, 1000),
      );
      const after = await t.run((ctx) => ctx.db.get(subId));
      expect(after?.status).toBe('canceled');
      expect(after?.disputeHold).toBeUndefined();

      await t.mutation(
        api.billing.processStripeWebhook,
        disputeEvent('evt_won_after_lost', 'restore', { stripeCheckoutSessionId: 'cs_disputed' }, 2000),
      );
      expect(await planOf(t, userId)).toBe('free');
    });

    it('lets a late checkout grant once the dispute that marked it is won', async () => {
      const t = makeConvexTest();
      const consoleWarn = vi.spyOn(console, 'warn').mockImplementation(() => {});
      const { userId } = await t.run(async (ctx) => {
        const userId = await ctx.db.insert('users', { email: 'dispute-mark@test.com' });
        await ctx.db.insert('stripeCustomers', {
          userId,
          stripeCustomerId: 'cus_dispute',
          email: 'dispute-mark@test.com',
          createdAt: Date.now(),
          updatedAt: Date.now(),
        });
        return { userId };
      });

      await t.mutation(
        api.billing.processStripeWebhook,
        disputeEvent('evt_mark_pause', 'pause', { stripeCheckoutSessionId: 'cs_late' }),
      );
      await t.mutation(
        api.billing.processStripeWebhook,
        disputeEvent('evt_mark_won', 'restore', { stripeCheckoutSessionId: 'cs_late' }, 1000),
      );
      await t.mutation(api.billing.processStripeWebhook, {
        bridgeSecret: BRIDGE_SECRET,
        stripeEventId: 'evt_mark_checkout',
        type: 'checkout.session.completed',
        createdAt: Date.now() + 2000,
        stripeCustomerId: 'cus_dispute',
        stripeCheckoutSessionId: 'cs_late',
        planCode: 'pro_3m_150',
        status: 'active',
      });

      expect(await planOf(t, userId)).toBe('pro_3m_150');
      consoleWarn.mockRestore();
    });
  });

  describe('dispute events out of order and late checkouts', () => {
    const DAY = 24 * 60 * 60 * 1000;

    async function seedSubscription(t: ConvexTestHarness) {
      return t.run(async (ctx) => {
        const userId = await ctx.db.insert('users', { email: 'dispute@test.com' });
        await ctx.db.insert('stripeCustomers', {
          userId,
          stripeCustomerId: 'cus_dispute',
          email: 'dispute@test.com',
          createdAt: Date.now(),
          updatedAt: Date.now(),
        });
        const subId = await ctx.db.insert('billingSubscriptions', {
          userId,
          planCode: 'followup_monthly_1999',
          status: 'active',
          stripeSubscriptionId: 'sub_disputed',
          stripeCustomerId: 'cus_dispute',
          currentPeriodStart: Date.now() - 5 * DAY,
          currentPeriodEnd: Date.now() + 25 * DAY,
          cancelAtPeriodEnd: false,
          lastStripeEventAt: Date.now(),
          createdAt: Date.now(),
          updatedAt: Date.now(),
        });
        return { userId, subId };
      });
    }

    function disputeEvent(id: string, disputeAction: 'pause' | 'restore' | 'finalize', type: string) {
      return {
        bridgeSecret: BRIDGE_SECRET,
        stripeEventId: id,
        type,
        // Dispute events are not subscription snapshots; an older timestamp must still apply.
        createdAt: Date.now() - DAY,
        stripeCustomerId: 'cus_dispute',
        stripeSubscriptionId: 'sub_disputed',
        stripePaymentIntentId: 'pi_disputed',
        stripeDisputeId: 'dp_1',
        disputeAction,
        status: 'canceled' as const,
      };
    }

    async function planOf(t: ConvexTestHarness, userId: Id<'users'>) {
      return (await t.withIdentity({ subject: `${userId}|session` }).query(api.billing.getMyEntitlements, {})).planCode;
    }

    it('applies dispute events older than the last subscription event', async () => {
      const t = makeConvexTest();
      const { userId, subId } = await seedSubscription(t);
      const before = await t.run((ctx) => ctx.db.get(subId));

      await t.mutation(
        api.billing.processStripeWebhook,
        disputeEvent('evt_dp_created', 'pause', 'charge.dispute.created'),
      );
      expect(await planOf(t, userId)).toBe('free');

      await t.mutation(
        api.billing.processStripeWebhook,
        disputeEvent('evt_dp_won', 'restore', 'charge.dispute.closed'),
      );
      const after = await t.run((ctx) => ctx.db.get(subId));
      expect(await planOf(t, userId)).toBe('followup_monthly_1999');
      expect(after).toMatchObject({
        status: 'active',
        currentPeriodStart: before?.currentPeriodStart,
        currentPeriodEnd: before?.currentPeriodEnd,
        cancelAtPeriodEnd: false,
      });
      expect(after?.disputeHold).toBeUndefined();
    });

    it('keeps access paused when a subscription renewal lands during the dispute, and restores the renewed period', async () => {
      const t = makeConvexTest();
      const { userId, subId } = await seedSubscription(t);
      await t.mutation(
        api.billing.processStripeWebhook,
        disputeEvent('evt_dp_created', 'pause', 'charge.dispute.created'),
      );
      const renewedEnd = Date.now() + 55 * DAY;

      await t.mutation(api.billing.processStripeWebhook, {
        bridgeSecret: BRIDGE_SECRET,
        stripeEventId: 'evt_renewal',
        type: 'customer.subscription.updated',
        createdAt: Date.now() + 1000,
        stripeCustomerId: 'cus_dispute',
        stripeSubscriptionId: 'sub_disputed',
        planCode: 'followup_monthly_1999',
        status: 'active',
        currentPeriodStart: Date.now() + 25 * DAY,
        currentPeriodEnd: renewedEnd,
        cancelAtPeriodEnd: false,
      });
      expect(await planOf(t, userId)).toBe('free');

      await t.mutation(
        api.billing.processStripeWebhook,
        disputeEvent('evt_dp_won', 'restore', 'charge.dispute.closed'),
      );
      expect(await planOf(t, userId)).toBe('followup_monthly_1999');
      expect((await t.run((ctx) => ctx.db.get(subId)))?.currentPeriodEnd).toBe(renewedEnd);
    });

    it('holds a checkout that lands after its dispute and grants it once the dispute is won', async () => {
      const t = makeConvexTest();
      const consoleWarn = vi.spyOn(console, 'warn').mockImplementation(() => {});
      const userId = await t.run(async (ctx) => {
        const id = await ctx.db.insert('users', { email: 'early-dispute@test.com' });
        await ctx.db.insert('stripeCustomers', {
          userId: id,
          stripeCustomerId: 'cus_dispute',
          email: 'early-dispute@test.com',
          createdAt: Date.now(),
          updatedAt: Date.now(),
        });
        return id;
      });
      const oneOff = {
        stripeSubscriptionId: undefined,
        stripeCheckoutSessionId: 'cs_disputed',
      };
      await t.mutation(api.billing.processStripeWebhook, {
        ...disputeEvent('evt_dp_first', 'pause', 'charge.dispute.created'),
        ...oneOff,
      });
      const expiry = Date.now() + 90 * DAY;
      await t.mutation(api.billing.processStripeWebhook, {
        bridgeSecret: BRIDGE_SECRET,
        stripeEventId: 'evt_checkout_after_dispute',
        type: 'checkout.session.completed',
        createdAt: Date.now(),
        stripeCustomerId: 'cus_dispute',
        stripeCheckoutSessionId: 'cs_disputed',
        stripePaymentIntentId: 'pi_disputed',
        planCode: 'pro_3m_150',
        status: 'active',
        currentPeriodEnd: expiry,
      });
      expect(await planOf(t, userId)).toBe('free');

      await t.mutation(api.billing.processStripeWebhook, {
        ...disputeEvent('evt_dp_won', 'restore', 'charge.dispute.closed'),
        ...oneOff,
      });
      expect(await planOf(t, userId)).toBe('pro_3m_150');
      consoleWarn.mockRestore();
    });

    it('refuses a checkout that lands after a lost dispute', async () => {
      const t = makeConvexTest();
      const consoleWarn = vi.spyOn(console, 'warn').mockImplementation(() => {});
      const userId = await t.run(async (ctx) => {
        const id = await ctx.db.insert('users', { email: 'lost-dispute@test.com' });
        await ctx.db.insert('stripeCustomers', {
          userId: id,
          stripeCustomerId: 'cus_dispute',
          email: 'lost-dispute@test.com',
          createdAt: Date.now(),
          updatedAt: Date.now(),
        });
        return id;
      });
      const oneOff = { stripeSubscriptionId: undefined, stripeCheckoutSessionId: 'cs_lost' };
      await t.mutation(api.billing.processStripeWebhook, {
        ...disputeEvent('evt_dp_first', 'pause', 'charge.dispute.created'),
        ...oneOff,
      });
      await t.mutation(api.billing.processStripeWebhook, {
        ...disputeEvent('evt_dp_lost', 'finalize', 'charge.dispute.closed'),
        ...oneOff,
      });
      await t.mutation(api.billing.processStripeWebhook, {
        bridgeSecret: BRIDGE_SECRET,
        stripeEventId: 'evt_checkout_after_loss',
        type: 'checkout.session.completed',
        createdAt: Date.now(),
        stripeCustomerId: 'cus_dispute',
        stripeCheckoutSessionId: 'cs_lost',
        stripePaymentIntentId: 'pi_disputed',
        planCode: 'pro_3m_150',
        status: 'active',
        currentPeriodEnd: Date.now() + 90 * DAY,
      });
      await t.mutation(api.billing.processStripeWebhook, {
        ...disputeEvent('evt_dp_stray_won', 'restore', 'charge.dispute.closed'),
        ...oneOff,
      });
      expect(await planOf(t, userId)).toBe('free');
      consoleWarn.mockRestore();
    });
  });

  describe('ordering guard', () => {
    it('ignores an out-of-order Stripe event (older createdAt) after a newer one landed', async () => {
      const t = makeConvexTest();
      const consoleWarn = vi.spyOn(console, 'warn').mockImplementation(() => {});

      const { subId } = await t.run(async (ctx) => {
        const uid = await ctx.db.insert('users', { email: 'ordering@test.com' });
        await ctx.db.insert('stripeCustomers', {
          userId: uid,
          stripeCustomerId: 'cus_ord',
          email: 'ordering@test.com',
          createdAt: Date.now(),
          updatedAt: Date.now(),
        });
        return {
          subId: await ctx.db.insert('billingSubscriptions', {
            userId: uid,
            planCode: 'pro_monthly_4900',
            status: 'canceled',
            stripeSubscriptionId: 'sub_ord',
            stripeCustomerId: 'cus_ord',
            lastStripeEventAt: 2_000_000,
            createdAt: Date.now(),
            updatedAt: Date.now(),
          }),
        };
      });

      // Older event arriving late: should be ignored
      await t.mutation(api.billing.processStripeWebhook, {
        bridgeSecret: BRIDGE_SECRET,
        stripeEventId: 'evt_stale',
        type: 'customer.subscription.updated',
        createdAt: 1_000_000,
        stripeCustomerId: 'cus_ord',
        stripeSubscriptionId: 'sub_ord',
        status: 'active',
        planCode: 'pro_monthly_4900',
      });

      const sub = await t.run((ctx) => ctx.db.get(subId as Id<'billingSubscriptions'>));
      expect(sub?.status).toBe('canceled');
      expect(sub?.lastStripeEventAt).toBe(2_000_000);
      consoleWarn.mockRestore();
    });

    it('applies a newer Stripe event and bumps lastStripeEventAt', async () => {
      const t = makeConvexTest();

      const { subId } = await t.run(async (ctx) => {
        const uid = await ctx.db.insert('users', { email: 'newer@test.com' });
        await ctx.db.insert('stripeCustomers', {
          userId: uid,
          stripeCustomerId: 'cus_new',
          email: 'newer@test.com',
          createdAt: Date.now(),
          updatedAt: Date.now(),
        });
        return {
          subId: await ctx.db.insert('billingSubscriptions', {
            userId: uid,
            planCode: 'pro_monthly_4900',
            status: 'active',
            stripeSubscriptionId: 'sub_new',
            stripeCustomerId: 'cus_new',
            lastStripeEventAt: 1_000_000,
            createdAt: Date.now(),
            updatedAt: Date.now(),
          }),
        };
      });

      await t.mutation(api.billing.processStripeWebhook, {
        bridgeSecret: BRIDGE_SECRET,
        stripeEventId: 'evt_newer',
        type: 'customer.subscription.deleted',
        createdAt: 2_000_000,
        stripeCustomerId: 'cus_new',
        stripeSubscriptionId: 'sub_new',
        status: 'canceled',
        planCode: 'pro_monthly_4900',
      });

      const sub = await t.run((ctx) => ctx.db.get(subId as Id<'billingSubscriptions'>));
      expect(sub?.status).toBe('canceled');
      expect(sub?.lastStripeEventAt).toBe(2_000_000);
    });

    it('applies event and stamps field on legacy row (lastStripeEventAt undefined)', async () => {
      const t = makeConvexTest();

      const { subId } = await t.run(async (ctx) => {
        const uid = await ctx.db.insert('users', { email: 'legacy@test.com' });
        await ctx.db.insert('stripeCustomers', {
          userId: uid,
          stripeCustomerId: 'cus_legacy',
          email: 'legacy@test.com',
          createdAt: Date.now(),
          updatedAt: Date.now(),
        });
        return {
          subId: await ctx.db.insert('billingSubscriptions', {
            userId: uid,
            planCode: 'pro_monthly_4900',
            status: 'active',
            stripeSubscriptionId: 'sub_legacy',
            stripeCustomerId: 'cus_legacy',
            createdAt: Date.now(),
            updatedAt: Date.now(),
          }),
        };
      });

      await t.mutation(api.billing.processStripeWebhook, {
        bridgeSecret: BRIDGE_SECRET,
        stripeEventId: 'evt_legacy',
        type: 'customer.subscription.updated',
        createdAt: 1_234_567,
        stripeCustomerId: 'cus_legacy',
        stripeSubscriptionId: 'sub_legacy',
        status: 'past_due',
        planCode: 'pro_monthly_4900',
      });

      const sub = await t.run((ctx) => ctx.db.get(subId as Id<'billingSubscriptions'>));
      expect(sub?.status).toBe('past_due');
      expect(sub?.lastStripeEventAt).toBe(1_234_567);
    });

    it('persists lastStripeEventAt on initial insert', async () => {
      const t = makeConvexTest();

      const userId = await t.run(async (ctx) => {
        const uid = await ctx.db.insert('users', { email: 'fresh@test.com' });
        await ctx.db.insert('stripeCustomers', {
          userId: uid,
          stripeCustomerId: 'cus_fresh',
          email: 'fresh@test.com',
          createdAt: Date.now(),
          updatedAt: Date.now(),
        });
        return uid;
      });

      await t.mutation(api.billing.processStripeWebhook, {
        bridgeSecret: BRIDGE_SECRET,
        stripeEventId: 'evt_fresh',
        type: 'checkout.session.completed',
        createdAt: 1_500_000,
        stripeCustomerId: 'cus_fresh',
        stripeSubscriptionId: 'sub_fresh',
        stripeCheckoutSessionId: 'cs_fresh',
        status: 'active',
        planCode: 'pro_3m_150',
      });

      const subs = await t.run((ctx) =>
        ctx.db
          .query('billingSubscriptions')
          .withIndex('by_user', (q) => q.eq('userId', userId))
          .collect(),
      );
      expect(subs[0].lastStripeEventAt).toBe(1_500_000);
    });
  });

  describe('syncStripeCustomer side effect', () => {
    it('upserts the stripeCustomers row and updates the email from users table', async () => {
      const t = makeConvexTest();

      const userId = await t.run(async (ctx) => {
        const uid = await ctx.db.insert('users', { email: 'new@email.com' });
        await ctx.db.insert('stripeCustomers', {
          userId: uid,
          stripeCustomerId: 'cus_stale_email',
          email: 'old@email.com', // stale
          createdAt: Date.now(),
          updatedAt: Date.now() - 10_000,
        });
        return uid;
      });

      await t.mutation(api.billing.processStripeWebhook, {
        bridgeSecret: BRIDGE_SECRET,
        stripeEventId: 'evt_sync',
        type: 'checkout.session.completed',
        createdAt: Date.now(),
        stripeCustomerId: 'cus_stale_email',
        planCode: 'pro_3m_150',
        status: 'active',
      });

      const customer = await t.run((ctx) =>
        ctx.db
          .query('stripeCustomers')
          .withIndex('by_user', (q) => q.eq('userId', userId))
          .first(),
      );
      // Email should be refreshed from the users table
      expect(customer?.email).toBe('new@email.com');
    });
  });

  describe('bridge auth (fail-closed)', () => {
    it('rejects the call when the bridge secret is not configured in the env', async () => {
      const t = makeConvexTest();
      delete process.env.STRIPE_WEBHOOK_BRIDGE_SECRET;

      await expect(
        t.mutation(api.billing.processStripeWebhook, {
          bridgeSecret: 'anything',
          stripeEventId: 'evt_no_env',
          type: 'checkout.session.completed',
          createdAt: Date.now(),
        }),
      ).rejects.toThrow(/not configured/);

      // Nothing must be persisted when the call is refused.
      const events = await t.run((ctx) => ctx.db.query('billingEvents').collect());
      expect(events).toHaveLength(0);
    });

    it('rejects the call when the provided bridge secret does not match', async () => {
      const t = makeConvexTest();
      process.env.STRIPE_WEBHOOK_BRIDGE_SECRET = BRIDGE_SECRET;

      await expect(
        t.mutation(api.billing.processStripeWebhook, {
          bridgeSecret: 'wrong-secret',
          stripeEventId: 'evt_bad_secret',
          type: 'checkout.session.completed',
          createdAt: Date.now(),
        }),
      ).rejects.toThrow(/Unauthorized server-bridge call/);

      const events = await t.run((ctx) => ctx.db.query('billingEvents').collect());
      expect(events).toHaveLength(0);
    });

    it('rejects a call that omits the bridge secret entirely', async () => {
      const t = makeConvexTest();
      process.env.STRIPE_WEBHOOK_BRIDGE_SECRET = BRIDGE_SECRET;

      await expect(
        t.mutation(api.billing.processStripeWebhook, {
          stripeEventId: 'evt_missing_secret',
          type: 'checkout.session.completed',
          createdAt: Date.now(),
        }),
      ).rejects.toThrow(/Unauthorized server-bridge call/);
    });
  });

  describe('Stripe customer ownership', () => {
    it('requires the server bridge for customer mapping writes', async () => {
      const t = makeConvexTest();
      const userId = await t.run((ctx) => ctx.db.insert('users', { email: 'customer@example.com' }));

      await expect(
        t
          .withIdentity({ subject: userId as string })
          .mutation(api.billing.upsertCustomerForCurrentUser, { stripeCustomerId: 'cus_untrusted' }),
      ).rejects.toThrow(/Unauthorized server-bridge call/);
    });

    it('does not reassign a Stripe customer owned by another user', async () => {
      const t = makeConvexTest();
      const { firstUserId, secondUserId } = await t.run(async (ctx) => {
        const firstUserId = await ctx.db.insert('users', { email: 'first@example.com' });
        const secondUserId = await ctx.db.insert('users', { email: 'second@example.com' });
        await ctx.db.insert('stripeCustomers', {
          userId: firstUserId,
          email: 'first@example.com',
          stripeCustomerId: 'cus_shared',
          createdAt: Date.now(),
          updatedAt: Date.now(),
        });
        return { firstUserId, secondUserId };
      });

      await expect(
        t.withIdentity({ subject: secondUserId as string }).mutation(api.billing.upsertCustomerForCurrentUser, {
          bridgeSecret: BRIDGE_SECRET,
          stripeCustomerId: 'cus_shared',
        }),
      ).rejects.toThrow(/already associated/);

      const customer = await t.run((ctx) =>
        ctx.db
          .query('stripeCustomers')
          .withIndex('by_stripeCustomerId', (q) => q.eq('stripeCustomerId', 'cus_shared'))
          .first(),
      );
      expect(customer?.userId).toBe(firstUserId);
    });

    it('creates a mapping for the authenticated user through the bridge', async () => {
      const t = makeConvexTest();
      const userId = await t.run((ctx) => ctx.db.insert('users', { email: 'new@example.com' }));

      await t.withIdentity({ subject: userId as string }).mutation(api.billing.upsertCustomerForCurrentUser, {
        bridgeSecret: BRIDGE_SECRET,
        stripeCustomerId: 'cus_new',
      });

      const customer = await t.run((ctx) =>
        ctx.db
          .query('stripeCustomers')
          .withIndex('by_user', (q) => q.eq('userId', userId))
          .first(),
      );
      expect(customer).toMatchObject({ userId, stripeCustomerId: 'cus_new' });
    });
  });
});

describe('billing.getCheckoutEligibility', () => {
  it('blocks the same active plan', async () => {
    const t = makeConvexTest();
    const userId = await t.run(async (ctx) => {
      const userId = await ctx.db.insert('users', { email: 'active@example.com' });
      await ctx.db.insert('billingSubscriptions', {
        userId,
        planCode: 'pro_3m_150',
        status: 'active',
        expiresAt: Date.now() + 60_000,
        createdAt: Date.now(),
        updatedAt: Date.now(),
      });
      return userId;
    });

    const eligibility = await t
      .withIdentity({ subject: userId as string })
      .query(api.billing.getCheckoutEligibility, { planCode: 'pro_3m_150' });

    expect(eligibility).toMatchObject({ allowed: false, allowPromotionCodes: true });
  });

  it.each([
    ['elite_6m_1500', 'elite_3m_500'],
    ['elite_3m_500', 'elite_6m_1500'],
  ] as const)(
    'blocks buying Elite while another Elite code is active (%s active, %s requested)',
    async (active, requested) => {
      const t = makeConvexTest();
      const userId = await t.run(async (ctx) => {
        const userId = await ctx.db.insert('users', { email: `elite-${active}@example.com` });
        await ctx.db.insert('billingSubscriptions', {
          userId,
          planCode: active,
          status: 'active',
          expiresAt: Date.now() + 60_000,
          createdAt: Date.now(),
          updatedAt: Date.now(),
        });
        return userId;
      });

      const eligibility = await t
        .withIdentity({ subject: userId as string })
        .query(api.billing.getCheckoutEligibility, { planCode: requested });

      expect(eligibility).toMatchObject({ allowed: false, activePlanCode: active });
    },
  );

  it.each(['elite_3m_500', 'elite_6m_1500'] as const)(
    'blocks buying Pro while %s is active (Elite already covers it)',
    async (active) => {
      const t = makeConvexTest();
      const userId = await t.run(async (ctx) => {
        const userId = await ctx.db.insert('users', { email: `pro-under-${active}@example.com` });
        await ctx.db.insert('billingSubscriptions', {
          userId,
          planCode: active,
          status: 'active',
          expiresAt: Date.now() + 60_000,
          createdAt: Date.now(),
          updatedAt: Date.now(),
        });
        return userId;
      });

      const eligibility = await t
        .withIdentity({ subject: userId as string })
        .query(api.billing.getCheckoutEligibility, { planCode: 'pro_3m_150' });

      expect(eligibility).toMatchObject({ allowed: false, activePlanCode: active });
    },
  );

  it('lets an active Pro buyer upgrade to elite_3m_500', async () => {
    const t = makeConvexTest();
    const userId = await t.run(async (ctx) => {
      const userId = await ctx.db.insert('users', { email: 'upgrade@example.com' });
      await ctx.db.insert('billingSubscriptions', {
        userId,
        planCode: 'pro_3m_150',
        status: 'active',
        expiresAt: Date.now() + 60_000,
        createdAt: Date.now(),
        updatedAt: Date.now(),
      });
      return userId;
    });

    const eligibility = await t
      .withIdentity({ subject: userId as string })
      .query(api.billing.getCheckoutEligibility, { planCode: 'elite_3m_500' });

    expect(eligibility).toMatchObject({ allowed: true });
  });

  it('allows purchase after expiry but disables vouchers after a prior redemption', async () => {
    const t = makeConvexTest();
    const userId = await t.run(async (ctx) => {
      const userId = await ctx.db.insert('users', { email: 'expired@example.com' });
      await ctx.db.insert('billingSubscriptions', {
        userId,
        planCode: 'pro_3m_150',
        status: 'active',
        expiresAt: Date.now() - 1,
        createdAt: Date.now() - 90_000,
        updatedAt: Date.now() - 90_000,
      });
      await ctx.db.insert('voucherRedemptions', {
        userId,
        planCode: 'pro_3m_150',
        stripeEventId: 'evt_prior',
        stripeCheckoutSessionId: 'cs_prior',
        amountDiscount: 15_000,
        currency: 'eur',
        status: 'confirmed',
        redeemedAt: Date.now() - 90_000,
      });
      return userId;
    });

    const eligibility = await t
      .withIdentity({ subject: userId as string })
      .query(api.billing.getCheckoutEligibility, { planCode: 'pro_3m_150' });

    expect(eligibility).toMatchObject({ allowed: true, allowPromotionCodes: false });
  });
});

describe('billing.getIntegrityDigestData', () => {
  it('reports active overlaps, repeated vouchers, and recently prevented duplicates', async () => {
    const t = makeConvexTest();
    await t.run(async (ctx) => {
      const userId = await ctx.db.insert('users', { email: 'integrity@example.com' });
      const base = {
        userId,
        planCode: 'pro_3m_150' as const,
        status: 'active' as const,
        expiresAt: Date.now() + 60_000,
        createdAt: Date.now(),
        updatedAt: Date.now(),
      };
      await ctx.db.insert('billingSubscriptions', { ...base, stripeCheckoutSessionId: 'cs_one' });
      await ctx.db.insert('billingSubscriptions', { ...base, stripeCheckoutSessionId: 'cs_two' });
      // Ended rows and resolved vouchers are not reported.
      const other = await ctx.db.insert('users', { email: 'ended@example.com' });
      for (const suffix of ['a', 'b']) {
        await ctx.db.insert('billingSubscriptions', {
          ...base,
          userId: other,
          status: 'canceled',
          stripeCheckoutSessionId: `cs_ended_${suffix}`,
        });
        await ctx.db.insert('voucherRedemptions', {
          userId: other,
          planCode: 'pro_3m_150',
          stripeEventId: `evt_ended_${suffix}`,
          stripeCheckoutSessionId: `cs_ended_${suffix}`,
          amountDiscount: 15_000,
          status: suffix === 'a' ? 'confirmed' : 'superseded',
          redeemedAt: Date.now(),
        });
      }
      for (const suffix of ['one', 'two']) {
        await ctx.db.insert('voucherRedemptions', {
          userId,
          planCode: 'pro_3m_150',
          stripeEventId: `evt_${suffix}`,
          stripeCheckoutSessionId: `cs_${suffix}`,
          amountDiscount: 15_000,
          status: 'confirmed',
          redeemedAt: Date.now(),
        });
      }
      await ctx.db.insert('billingEvents', {
        stripeEventId: 'integrity:evt_recent',
        type: 'billing.integrity.duplicate_active_plan',
        status: 'processed',
        createdAt: Date.now(),
        processedAt: Date.now(),
      });
      // Outside the 24 h window: must not be counted.
      await ctx.db.insert('billingEvents', {
        stripeEventId: 'integrity:evt_old',
        type: 'billing.integrity.duplicate_active_plan',
        status: 'processed',
        createdAt: Date.now() - 2 * 24 * 60 * 60 * 1000,
        processedAt: Date.now(),
      });
    });

    const result = await t.query(internal.billing.getIntegrityDigestData, {});

    expect(result).toMatchObject({ total: 3, overlaps: 1, duplicateVoucherUsers: 1, preventedLast24h: 1 });
    expect(result.samples).toHaveLength(3);
  });
});

describe('caller-scoped billing reads', () => {
  const DAY_MS = 24 * 60 * 60 * 1000;

  function asUser(t: ConvexTestHarness, userId: Id<'users'>) {
    return t.withIdentity({ subject: `${userId}|session` });
  }

  /**
   * Two accounts, each with its own Stripe customer and plan. The other
   * account is seeded first, so a lookup that drops the owner filter returns
   * its rows to the caller. The caller's Pro plan has expired.
   */
  async function seedTwoAccounts(t: ConvexTestHarness) {
    return t.run(async (ctx) => {
      const now = Date.now();
      const otherId = await ctx.db.insert('users', { email: 'other@example.com' });
      const callerId = await ctx.db.insert('users', { email: 'caller@example.com' });
      await ctx.db.insert('stripeCustomers', {
        userId: otherId,
        stripeCustomerId: 'cus_other',
        email: 'other@example.com',
        createdAt: now,
        updatedAt: now,
      });
      await ctx.db.insert('stripeCustomers', {
        userId: callerId,
        stripeCustomerId: 'cus_caller',
        email: 'caller@example.com',
        createdAt: now,
        updatedAt: now,
      });
      const otherSubId = await ctx.db.insert('billingSubscriptions', {
        userId: otherId,
        planCode: 'pro_3m_150',
        status: 'active',
        stripeCheckoutSessionId: 'cs_other',
        expiresAt: now + 30 * DAY_MS,
        createdAt: now,
        updatedAt: now,
      });
      const callerSubId = await ctx.db.insert('billingSubscriptions', {
        userId: callerId,
        planCode: 'pro_3m_150',
        status: 'active',
        stripeCheckoutSessionId: 'cs_caller',
        expiresAt: now - DAY_MS,
        createdAt: now - 91 * DAY_MS,
        updatedAt: now - DAY_MS,
      });
      return { callerId, otherId, callerSubId, otherSubId };
    });
  }

  describe('hasActiveSubscriptionForSession', () => {
    it.each([
      ["the caller's active row", true, 'caller', 'active'],
      ["another user's active row", false, 'other', 'active'],
      ["the caller's canceled row", false, 'caller', 'canceled'],
      ["an anonymous caller and someone's active row", false, 'anonymous', 'active'],
    ] as const)('for %s returns %s', async (_label, expected, owner, status) => {
      const t = makeConvexTest();
      const { callerId, otherId } = await t.run(async (ctx) => ({
        callerId: await ctx.db.insert('users', { email: 'caller@example.com' }),
        otherId: await ctx.db.insert('users', { email: 'other@example.com' }),
      }));
      await t.run((ctx) =>
        ctx.db.insert('billingSubscriptions', {
          userId: owner === 'other' ? otherId : callerId,
          planCode: 'pro_3m_150',
          status,
          stripeCheckoutSessionId: 'cs_1',
          expiresAt: Date.now() + 30 * DAY_MS,
          createdAt: Date.now(),
          updatedAt: Date.now(),
        }),
      );

      const reader = owner === 'anonymous' ? t : asUser(t, callerId);
      const result = await reader.query(api.billing.hasActiveSubscriptionForSession, {
        stripeCheckoutSessionId: 'cs_1',
      });

      expect(result).toBe(expected);
    });
  });

  describe('getMyBillingProfile', () => {
    it("returns only the caller's customer and subscriptions", async () => {
      const t = makeConvexTest();
      const { callerId, otherId, callerSubId, otherSubId } = await seedTwoAccounts(t);

      const mine = await asUser(t, callerId).query(api.billing.getMyBillingProfile, {});
      const theirs = await asUser(t, otherId).query(api.billing.getMyBillingProfile, {});

      expect(mine).toMatchObject({ email: 'caller@example.com', stripeCustomerId: 'cus_caller' });
      expect(mine?.subscriptions.map((s) => s._id)).toEqual([callerSubId]);
      expect(mine?.hasExpiredPremium).toBe(true);
      expect(theirs).toMatchObject({ email: 'other@example.com', stripeCustomerId: 'cus_other' });
      expect(theirs?.subscriptions.map((s) => s._id)).toEqual([otherSubId]);
      expect(theirs?.hasExpiredPremium).toBe(false);
    });

    it('returns null for an anonymous caller', async () => {
      const t = makeConvexTest();
      await seedTwoAccounts(t);

      expect(await t.query(api.billing.getMyBillingProfile, {})).toBeNull();
    });
  });

  describe('getMyStripeCustomer', () => {
    it("returns only the caller's Stripe customer, and none to an anonymous caller", async () => {
      const t = makeConvexTest();
      const { callerId, otherId } = await seedTwoAccounts(t);

      const mine = await asUser(t, callerId).query(api.billing.getMyStripeCustomer, {});
      const theirs = await asUser(t, otherId).query(api.billing.getMyStripeCustomer, {});

      expect(mine).toMatchObject({ userId: callerId, stripeCustomerId: 'cus_caller' });
      expect(theirs).toMatchObject({ userId: otherId, stripeCustomerId: 'cus_other' });
      expect(await t.query(api.billing.getMyStripeCustomer, {})).toBeNull();
    });
  });

  describe('getMyEntitlements', () => {
    it('gives an anonymous caller the free unauthenticated entitlements', async () => {
      const t = makeConvexTest();
      await seedTwoAccounts(t);

      const entitlements = await t.query(api.billing.getMyEntitlements, {});

      expect(entitlements).toMatchObject({
        isAuthenticated: false,
        planCode: 'free',
        status: 'none',
        canUsePremium: false,
        usageWindow: 'lifetime',
      });
    });

    it.each([
      ['an admin', { isAdmin: true }],
      ['an active tester', { isTester: true, testerActivatedAt: Date.now() - DAY_MS }],
    ])('reports every remaining count of %s as unlimited (null)', async (_label, roles) => {
      const t = makeConvexTest();
      const userId = await t.run((ctx) => ctx.db.insert('users', { email: 'staff@example.com', ...roles }));

      const entitlements = await asUser(t, userId).query(api.billing.getMyEntitlements, {});

      expect(entitlements.usageWindow).toBe('unlimited');
      expect(entitlements.remainingByFeature).toEqual({
        cvRoast: null,
        salary: null,
        linkedin: null,
        mockInterview: null,
        coverLetter: null,
        resumeBuilder: null,
        jobFit: null,
        selfMapping: null,
      });
    });
  });
});
