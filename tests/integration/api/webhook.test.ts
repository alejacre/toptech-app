// @vitest-environment node
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { NextRequest } from 'next/server';

const mockMutation = vi.fn().mockResolvedValue({ duplicate: false, status: 'processed' });

vi.mock('@/lib/convex-client', () => ({
  getConvexClient: () => ({
    mutation: mockMutation,
    query: vi.fn(),
  }),
}));

const mockConstructEvent = vi.fn();
const mockSessionsList = vi.fn().mockResolvedValue({ data: [] });
const mockInvoicePaymentsList = vi.fn().mockResolvedValue({ data: [] });
const mockSubscriptionsRetrieve = vi.fn();
const mockSubscriptionsCancel = vi.fn().mockResolvedValue({});
const mockPaymentIntentsRetrieve = vi.fn();
const mockDisputesRetrieve = vi.fn();
const mockRefundsList = vi.fn().mockResolvedValue({ data: [] });

vi.mock('@/lib/billing/stripe', () => ({
  getStripeClient: () => ({
    webhooks: {
      constructEvent: mockConstructEvent,
    },
    checkout: { sessions: { list: mockSessionsList } },
    invoicePayments: { list: mockInvoicePaymentsList },
    subscriptions: { retrieve: mockSubscriptionsRetrieve, cancel: mockSubscriptionsCancel },
    paymentIntents: { retrieve: mockPaymentIntentsRetrieve },
    disputes: { retrieve: mockDisputesRetrieve },
    refunds: { list: mockRefundsList },
  }),
}));

import { getFunctionName } from 'convex/server';
import { api } from '../../../convex/_generated/api';
import { POST } from '@/app/api/billing/webhook/route';

const PAID_AT_S = 1_760_000_000;
const DAY_MS = 24 * 60 * 60 * 1000;

function createStripeEvent(type: string, data: Record<string, unknown>) {
  return {
    id: 'evt_test_123',
    type,
    created: Math.floor(Date.now() / 1000),
    data: { object: data },
  };
}

describe('POST /api/billing/webhook', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockMutation.mockResolvedValue({ duplicate: false, status: 'processed' });
    mockSessionsList.mockResolvedValue({ data: [] });
    mockInvoicePaymentsList.mockResolvedValue({ data: [] });
    mockSubscriptionsCancel.mockResolvedValue({});
    mockRefundsList.mockResolvedValue({ data: [] });
    process.env.STRIPE_WEBHOOK_SECRET = 'whsec_test';
    process.env.STRIPE_PRICE_PRO_3M_150 = 'price_pro_test';
    process.env.STRIPE_PRICE_FOLLOWUP_MONTHLY_1999 = 'price_followup_test';
    process.env.STRIPE_PRICE_ELITE_6M_1500 = 'price_elite_test';
    process.env.STRIPE_PRICE_ELITE_3M_500 = 'price_elite_3m_test';
  });

  function makeRequest(body = 'test-body') {
    return new NextRequest('http://localhost/api/billing/webhook', {
      method: 'POST',
      body,
      headers: {
        'stripe-signature': 'sig_test_123',
        'Content-Type': 'application/json',
      },
    });
  }

  it('should return 400 when signature is missing', async () => {
    const request = new NextRequest('http://localhost/api/billing/webhook', {
      method: 'POST',
      body: 'test',
    });

    const response = await POST(request);
    expect(response.status).toBe(400);
  });

  it('should return 400 when signature is invalid', async () => {
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});
    mockConstructEvent.mockImplementation(() => {
      throw new Error('Invalid signature');
    });

    const response = await POST(makeRequest());
    expect(response.status).toBe(400);
    consoleError.mockRestore();
  });

  describe('checkout.session.completed', () => {
    it('should call mutation with valid planCode from metadata', async () => {
      const event = createStripeEvent('checkout.session.completed', {
        id: 'cs_test_123',
        customer: 'cus_123',
        subscription: 'sub_123',
        metadata: { planCode: 'pro_3m_150' },
        line_items: { data: [] },
      });
      mockConstructEvent.mockReturnValue(event);

      const response = await POST(makeRequest());
      const data = await response.json();

      expect(response.status).toBe(200);
      expect(data.received).toBe(true);
      expect(mockMutation).toHaveBeenCalledOnce();
      expect(mockMutation.mock.calls[0][1]).toMatchObject({
        planCode: 'pro_3m_150',
        status: 'active',
      });
    });

    it('does not grant a plan for a checkout whose payment was refunded before the event landed', async () => {
      mockConstructEvent.mockReturnValue(
        createStripeEvent('checkout.session.completed', {
          id: 'cs_late',
          customer: 'cus_late',
          payment_intent: 'pi_late',
          metadata: { planCode: 'pro_3m_150' },
          line_items: { data: [] },
        }),
      );
      mockPaymentIntentsRetrieve.mockResolvedValue({
        id: 'pi_late',
        latest_charge: { refunded: true, disputed: false },
      });

      const response = await POST(makeRequest());

      expect(response.status).toBe(200);
      expect(mockPaymentIntentsRetrieve).toHaveBeenCalledWith('pi_late', { expand: ['latest_charge'] });
      expect(mockMutation).not.toHaveBeenCalled();
    });

    it('grants the plan when the checkout payment stands', async () => {
      mockConstructEvent.mockReturnValue(
        createStripeEvent('checkout.session.completed', {
          id: 'cs_paid_ok',
          customer: 'cus_ok',
          payment_intent: 'pi_ok',
          metadata: { planCode: 'pro_3m_150' },
          line_items: { data: [] },
        }),
      );
      mockPaymentIntentsRetrieve.mockResolvedValue({
        id: 'pi_ok',
        latest_charge: { refunded: false, disputed: false },
      });

      const response = await POST(makeRequest());

      expect(response.status).toBe(200);
      expect(mockMutation).toHaveBeenCalledOnce();
      // Convex refuses the grant when a refund for this payment landed first.
      expect(mockMutation.mock.calls[0][1]).toMatchObject({
        stripeCheckoutSessionId: 'cs_paid_ok',
        stripePaymentIntentId: 'pi_ok',
      });
    });

    it('cancels the Stripe subscription of a follow-up checkout whose second full voucher was refused', async () => {
      mockConstructEvent.mockReturnValue(
        createStripeEvent('checkout.session.completed', {
          id: 'cs_second_voucher',
          customer: 'cus_123',
          subscription: 'sub_second_voucher',
          metadata: { planCode: 'followup_monthly_1999' },
          line_items: { data: [] },
        }),
      );
      mockMutation.mockResolvedValue({ duplicate: false, status: 'processed', voucherRejected: true });
      mockSubscriptionsRetrieve.mockResolvedValue({ id: 'sub_second_voucher', status: 'active' });

      const response = await POST(makeRequest());

      expect(response.status).toBe(200);
      expect(mockSubscriptionsCancel).toHaveBeenCalledWith('sub_second_voucher');
    });

    it('returns 500 when the Stripe cancel of a refused voucher fails, so Stripe retries', async () => {
      mockConstructEvent.mockReturnValue(
        createStripeEvent('checkout.session.completed', {
          id: 'cs_second_voucher',
          customer: 'cus_123',
          subscription: 'sub_second_voucher',
          metadata: { planCode: 'followup_monthly_1999' },
          line_items: { data: [] },
        }),
      );
      // A replay reports the refusal again (Convex dedupes the event).
      mockMutation.mockResolvedValue({ duplicate: true, status: 'processed', voucherRejected: true });
      mockSubscriptionsRetrieve.mockResolvedValue({ id: 'sub_second_voucher', status: 'active' });
      mockSubscriptionsCancel.mockRejectedValueOnce(new Error('Stripe unavailable'));
      const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});

      const response = await POST(makeRequest());

      expect(response.status).toBe(500);
      expect(mockSubscriptionsCancel).toHaveBeenCalledWith('sub_second_voucher');
      consoleError.mockRestore();
    });

    it('should resolve planCode from price ID when metadata is empty', async () => {
      const event = createStripeEvent('checkout.session.completed', {
        id: 'cs_test_456',
        customer: 'cus_456',
        subscription: 'sub_456',
        metadata: {},
        line_items: { data: [{ price: { id: 'price_pro_test' } }] },
      });
      mockConstructEvent.mockReturnValue(event);

      const response = await POST(makeRequest());
      expect(response.status).toBe(200);
      expect(mockMutation).toHaveBeenCalledOnce();
      expect(mockMutation.mock.calls[0][1]).toMatchObject({ planCode: 'pro_3m_150' });
    });

    it('should set a 90-day period for pro_3m_150 counted from the payment, not from processing', async () => {
      const event = {
        ...createStripeEvent('checkout.session.completed', {
          id: 'cs_pro_period',
          customer: 'cus_pro',
          metadata: { planCode: 'pro_3m_150' },
          line_items: { data: [] },
        }),
        created: PAID_AT_S,
      };
      mockConstructEvent.mockReturnValue(event);

      await POST(makeRequest());
      expect(mockMutation.mock.calls[0][1].currentPeriodEnd).toBe(PAID_AT_S * 1000 + 90 * DAY_MS);
    });

    it('should set 180-day period for elite_6m_1500', async () => {
      const event = {
        ...createStripeEvent('checkout.session.completed', {
          id: 'cs_elite',
          customer: 'cus_elite',
          metadata: { planCode: 'elite_6m_1500' },
          line_items: { data: [] },
        }),
        created: PAID_AT_S,
      };
      mockConstructEvent.mockReturnValue(event);

      await POST(makeRequest());
      const payload = mockMutation.mock.calls[0][1];
      expect(payload.planCode).toBe('elite_6m_1500');
      expect(payload.currentPeriodEnd).toBe(PAID_AT_S * 1000 + 180 * DAY_MS);
    });

    it('should set a 90-day period for elite_3m_500 resolved from its price ID', async () => {
      const event = {
        ...createStripeEvent('checkout.session.completed', {
          id: 'cs_elite_3m',
          customer: 'cus_elite_3m',
          metadata: {},
          line_items: { data: [{ price: { id: 'price_elite_3m_test' } }] },
        }),
        created: PAID_AT_S,
      };
      mockConstructEvent.mockReturnValue(event);

      await POST(makeRequest());
      const payload = mockMutation.mock.calls[0][1];
      expect(payload.planCode).toBe('elite_3m_500');
      expect(payload.currentPeriodEnd).toBe(PAID_AT_S * 1000 + 90 * DAY_MS);
    });

    it('ignores a metadata plan code the app does not know and falls back to the price', async () => {
      mockConstructEvent.mockReturnValue(
        createStripeEvent('checkout.session.completed', {
          id: 'cs_bad_meta',
          customer: 'cus_bad_meta',
          metadata: { planCode: 'free_forever' },
          line_items: { data: [{ price: { id: 'price_pro_test' } }] },
        }),
      );

      const response = await POST(makeRequest());

      expect(response.status).toBe(200);
      expect(mockMutation.mock.calls[0][1]).toMatchObject({ planCode: 'pro_3m_150' });
    });

    it('should resolve elite planCode from price ID', async () => {
      const event = createStripeEvent('checkout.session.completed', {
        id: 'cs_elite_price',
        customer: 'cus_elite2',
        metadata: {},
        line_items: { data: [{ price: { id: 'price_elite_test' } }] },
      });
      mockConstructEvent.mockReturnValue(event);

      await POST(makeRequest());
      expect(mockMutation.mock.calls[0][1]).toMatchObject({ planCode: 'elite_6m_1500' });
    });

    it('waits for the delayed payment before granting the plan', async () => {
      const event = createStripeEvent('checkout.session.completed', {
        id: 'cs_delayed',
        customer: 'cus_delayed',
        payment_status: 'unpaid',
        metadata: { planCode: 'elite_3m_500' },
      });
      mockConstructEvent.mockReturnValue(event);

      const response = await POST(makeRequest());

      expect(response.status).toBe(200);
      expect(await response.json()).toEqual({ received: true, pending: 'payment' });
      expect(mockMutation).not.toHaveBeenCalled();
    });

    it('grants the plan when the delayed payment succeeds', async () => {
      const event = createStripeEvent('checkout.session.async_payment_succeeded', {
        id: 'cs_delayed',
        customer: 'cus_delayed',
        payment_status: 'paid',
        metadata: { planCode: 'elite_3m_500' },
      });
      mockConstructEvent.mockReturnValue(event);

      await POST(makeRequest());

      expect(mockMutation.mock.calls[0][1]).toMatchObject({
        planCode: 'elite_3m_500',
        stripeCheckoutSessionId: 'cs_delayed',
      });
    });

    it('grants nothing when the delayed payment fails', async () => {
      const consoleWarn = vi.spyOn(console, 'warn').mockImplementation(() => {});
      const event = createStripeEvent('checkout.session.async_payment_failed', {
        id: 'cs_delayed',
        payment_status: 'unpaid',
        metadata: { planCode: 'elite_3m_500' },
      });
      mockConstructEvent.mockReturnValue(event);

      const response = await POST(makeRequest());

      expect(response.status).toBe(200);
      expect(mockMutation).not.toHaveBeenCalled();
      consoleWarn.mockRestore();
    });

    it('records Payment Link checkouts against the buyer without granting a plan', async () => {
      const event = createStripeEvent('checkout.session.completed', {
        id: 'cs_session_link',
        customer: null,
        payment_link: 'plink_coaching_session',
        client_reference_id: 'user_coaching_buyer',
        metadata: {},
      });
      mockConstructEvent.mockReturnValue(event);

      const response = await POST(makeRequest());
      const data = await response.json();

      expect(response.status).toBe(200);
      expect(data).toEqual({ received: true, ignored: 'payment_link' });
      expect(mockMutation).toHaveBeenCalledOnce();
      const [ref, args] = mockMutation.mock.calls[0];
      expect(getFunctionName(ref)).toBe(getFunctionName(api.billing.recordPaymentLinkSale));
      expect(args).toMatchObject({
        stripeEventId: 'evt_test_123',
        stripeCheckoutSessionId: 'cs_session_link',
        clientReferenceId: 'user_coaching_buyer',
      });
    });

    it('should return 500 when planCode is unresolved', async () => {
      const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});
      const event = createStripeEvent('checkout.session.completed', {
        id: 'cs_test_789',
        customer: 'cus_789',
        subscription: 'sub_789',
        metadata: {},
        line_items: { data: [{ price: { id: 'price_unknown' } }] },
      });
      mockConstructEvent.mockReturnValue(event);

      const response = await POST(makeRequest());
      const data = await response.json();

      expect(response.status).toBe(500);
      expect(data.error).toBe('planCode unresolved');
      expect(mockMutation).not.toHaveBeenCalled();
      consoleError.mockRestore();
    });
  });

  describe('subscription events', () => {
    it('should process subscription.updated with valid planCode', async () => {
      const event = createStripeEvent('customer.subscription.updated', {
        id: 'sub_123',
        customer: 'cus_123',
        metadata: { planCode: 'followup_monthly_1999' },
        status: 'active',
        cancel_at_period_end: false,
        items: {
          data: [
            {
              price: { id: 'price_followup_test' },
              current_period_start: 1700000000,
              current_period_end: 1702592000,
            },
          ],
        },
      });
      mockConstructEvent.mockReturnValue(event);

      const response = await POST(makeRequest());
      expect(response.status).toBe(200);
      expect(mockMutation).toHaveBeenCalledOnce();
      expect(mockMutation.mock.calls[0][1]).toMatchObject({
        planCode: 'followup_monthly_1999',
        status: 'active',
      });
    });

    it('forwards a status-only update when the price maps to no plan (legacy prices)', async () => {
      const event = createStripeEvent('customer.subscription.deleted', {
        id: 'sub_legacy_basic',
        customer: 'cus_legacy',
        metadata: {},
        status: 'canceled',
        cancel_at_period_end: false,
        items: { data: [{ price: { id: 'price_basic_legacy' } }] },
      });
      mockConstructEvent.mockReturnValue(event);

      const response = await POST(makeRequest());
      expect(response.status).toBe(200);
      const args = mockMutation.mock.calls[0][1];
      expect(args).toMatchObject({ stripeSubscriptionId: 'sub_legacy_basic', status: 'canceled' });
      expect(args.planCode).toBeUndefined();
    });

    it('reads the period from the subscription on endpoints pinned to an older API version', async () => {
      const event = createStripeEvent('customer.subscription.updated', {
        id: 'sub_old_api',
        customer: 'cus_old_api',
        metadata: { planCode: 'pro_monthly_4900' },
        status: 'active',
        cancel_at_period_end: false,
        current_period_start: 1700000000,
        current_period_end: 1702592000,
        items: { data: [{ price: { id: 'price_unknown' } }] },
      });
      mockConstructEvent.mockReturnValue(event);

      const response = await POST(makeRequest());
      expect(response.status).toBe(200);
      expect(mockMutation.mock.calls[0][1]).toMatchObject({
        currentPeriodStart: 1700000000 * 1000,
        currentPeriodEnd: 1702592000 * 1000,
      });
    });

    // Convex grants paid access only for active and trialing, so every other
    // Stripe status (including ones Stripe adds later) must map to a non-paying one.
    it.each([
      ['trialing', 'trialing'],
      ['past_due', 'past_due'],
      ['paused', 'past_due'],
      ['unpaid', 'unpaid'],
      ['incomplete', 'incomplete'],
      ['incomplete_expired', 'incomplete'],
      ['some_future_status', 'incomplete'],
    ])('forwards Stripe status %s as %s', async (stripeStatus, expected) => {
      mockConstructEvent.mockReturnValue(
        createStripeEvent('customer.subscription.updated', {
          id: 'sub_status',
          customer: 'cus_status',
          metadata: { planCode: 'followup_monthly_1999' },
          status: stripeStatus,
          cancel_at_period_end: false,
          items: { data: [{ price: { id: 'price_followup_test' } }] },
        }),
      );

      const response = await POST(makeRequest());

      expect(response.status).toBe(200);
      expect(mockMutation).toHaveBeenCalledOnce();
      expect(getFunctionName(mockMutation.mock.calls[0][0])).toBe(getFunctionName(api.billing.processStripeWebhook));
      expect(mockMutation.mock.calls[0][1]).toMatchObject({ stripeSubscriptionId: 'sub_status', status: expected });
    });

    it('should map subscription.deleted to canceled status', async () => {
      const event = createStripeEvent('customer.subscription.deleted', {
        id: 'sub_del',
        customer: 'cus_del',
        metadata: { planCode: 'pro_3m_150' },
        status: 'canceled',
        cancel_at_period_end: false,
        items: {
          data: [{ price: { id: 'price_pro_test' }, current_period_start: 1700000000, current_period_end: 1702592000 }],
        },
      });
      mockConstructEvent.mockReturnValue(event);

      const response = await POST(makeRequest());
      expect(response.status).toBe(200);
      expect(mockMutation.mock.calls[0][1]).toMatchObject({ status: 'canceled' });
    });
  });

  describe('invoice.payment_failed', () => {
    it('should set status to past_due', async () => {
      const event = createStripeEvent('invoice.payment_failed', {
        customer: 'cus_fail',
        parent: { subscription_details: { subscription: 'sub_fail' } },
      });
      mockConstructEvent.mockReturnValue(event);

      const response = await POST(makeRequest());
      expect(response.status).toBe(200);
      expect(mockMutation.mock.calls[0][1]).toMatchObject({ status: 'past_due' });
    });

    it('reads the subscription from the invoice on endpoints pinned to an older API version', async () => {
      mockConstructEvent.mockReturnValue(
        createStripeEvent('invoice.payment_failed', { customer: 'cus_fail_old', subscription: 'sub_fail_old' }),
      );

      const response = await POST(makeRequest());
      expect(response.status).toBe(200);
      expect(mockMutation.mock.calls[0][1]).toMatchObject({
        stripeSubscriptionId: 'sub_fail_old',
        status: 'past_due',
      });
    });
  });

  describe('refunds and disputes', () => {
    it('cancels the one-off plan of a fully refunded checkout', async () => {
      mockConstructEvent.mockReturnValue(
        createStripeEvent('charge.refunded', {
          id: 'ch_full',
          customer: 'cus_refund',
          payment_intent: 'pi_one_off',
          refunded: true,
          amount_refunded: 15_000,
        }),
      );
      mockSessionsList.mockResolvedValue({ data: [{ id: 'cs_paid', subscription: null, payment_link: null }] });

      const response = await POST(makeRequest());

      expect(response.status).toBe(200);
      expect(mockSessionsList).toHaveBeenCalledWith({ payment_intent: 'pi_one_off', limit: 1 });
      expect(getFunctionName(mockMutation.mock.calls[0][0])).toBe(getFunctionName(api.billing.processStripeWebhook));
      expect(mockMutation.mock.calls[0][1]).toMatchObject({
        type: 'charge.refunded',
        stripeCustomerId: 'cus_refund',
        stripeCheckoutSessionId: 'cs_paid',
        stripePaymentIntentId: 'pi_one_off',
        status: 'canceled',
      });
      expect(mockMutation.mock.calls[0][1].planCode).toBeUndefined();
      // Then any pending withdrawal of that purchase is marked refunded.
      expect(getFunctionName(mockMutation.mock.calls[1][0])).toBe(getFunctionName(api.withdrawals.recordStripeRefund));
      expect(mockMutation.mock.calls[1][1]).toMatchObject({
        stripeCheckoutSessionId: 'cs_paid',
        amountRefundedCents: 15_000,
      });
    });

    it('marks a pending withdrawal refunded on a partial refund and stops its Follow-up subscription', async () => {
      mockConstructEvent.mockReturnValue(
        createStripeEvent('charge.refunded', {
          id: 'ch_partial_withdrawal',
          customer: 'cus_sub',
          payment_intent: 'pi_sub_checkout',
          refunded: false,
          amount_refunded: 1_000,
        }),
      );
      mockSessionsList.mockResolvedValue({
        data: [{ id: 'cs_sub', subscription: 'sub_followup', payment_link: null }],
      });
      mockSubscriptionsRetrieve.mockResolvedValue({ id: 'sub_followup', status: 'active' });
      mockMutation.mockResolvedValueOnce({ marked: true, endPlan: true, stripeSubscriptionId: 'sub_followup' });
      // The newest refund of the payment, read from Stripe (the event's charge may not carry it).
      mockRefundsList.mockResolvedValue({ data: [{ id: 're_dash' }] });

      const response = await POST(makeRequest());

      expect(response.status).toBe(200);
      expect(mockMutation).toHaveBeenCalledOnce();
      expect(getFunctionName(mockMutation.mock.calls[0][0])).toBe(getFunctionName(api.withdrawals.recordStripeRefund));
      expect(mockMutation.mock.calls[0][1]).toMatchObject({
        stripeCheckoutSessionId: 'cs_sub',
        stripeSubscriptionId: 'sub_followup',
        amountRefundedCents: 1_000,
        refundId: 're_dash',
      });
      expect(mockRefundsList).toHaveBeenCalledWith({ payment_intent: 'pi_sub_checkout', limit: 1 });
      expect(mockSubscriptionsCancel).toHaveBeenCalledWith('sub_followup');
    });

    it('still cancels the Follow-up subscription when Stripe retries an event already recorded', async () => {
      mockConstructEvent.mockReturnValue(
        createStripeEvent('charge.refunded', {
          id: 'ch_partial_retry',
          customer: 'cus_sub',
          payment_intent: 'pi_sub_checkout',
          refunded: false,
          amount_refunded: 1_000,
        }),
      );
      mockSessionsList.mockResolvedValue({
        data: [{ id: 'cs_sub', subscription: 'sub_followup', payment_link: null }],
      });
      mockSubscriptionsRetrieve.mockResolvedValue({ id: 'sub_followup', status: 'active' });
      mockMutation.mockResolvedValueOnce({ marked: false, endPlan: true, stripeSubscriptionId: 'sub_followup' });

      const response = await POST(makeRequest());

      expect(response.status).toBe(200);
      expect(mockSubscriptionsCancel).toHaveBeenCalledWith('sub_followup');
    });

    it('keeps the plan on a partial refund of a purchase with no pending withdrawal', async () => {
      const consoleLog = vi.spyOn(console, 'log').mockImplementation(() => {});
      mockConstructEvent.mockReturnValue(
        createStripeEvent('charge.refunded', {
          id: 'ch_goodwill',
          customer: 'cus_refund',
          payment_intent: 'pi_one_off',
          refunded: false,
          amount_refunded: 500,
        }),
      );
      mockSessionsList.mockResolvedValue({ data: [{ id: 'cs_paid', subscription: null, payment_link: null }] });
      mockMutation.mockResolvedValueOnce({ marked: false, endPlan: false, stripeSubscriptionId: null });

      const response = await POST(makeRequest());

      expect(response.status).toBe(200);
      expect(mockMutation).toHaveBeenCalledOnce();
      expect(mockSubscriptionsCancel).not.toHaveBeenCalled();
      consoleLog.mockRestore();
    });

    it('keeps the plan on a partial refund', async () => {
      const consoleLog = vi.spyOn(console, 'log').mockImplementation(() => {});
      mockConstructEvent.mockReturnValue(
        createStripeEvent('charge.refunded', {
          id: 'ch_partial',
          customer: 'cus_refund',
          payment_intent: 'pi_one_off',
          refunded: false,
        }),
      );

      const response = await POST(makeRequest());

      expect(response.status).toBe(200);
      expect(mockMutation).not.toHaveBeenCalled();
      consoleLog.mockRestore();
    });

    const renewalInvoicePayment = {
      data: [
        {
          invoice: {
            id: 'in_1',
            customer: 'cus_sub',
            parent: { subscription_details: { subscription: 'sub_followup' } },
          },
        },
      ],
    };

    function disputeEvent(type: string, status: string) {
      mockDisputesRetrieve.mockResolvedValue({ id: 'dp_1', status, payment_intent: 'pi_renewal' });
      return createStripeEvent(type, { id: 'dp_1', charge: 'ch_sub', payment_intent: 'pi_renewal', status });
    }

    it('pauses access on a real chargeback without canceling the Stripe subscription', async () => {
      mockConstructEvent.mockReturnValue(disputeEvent('charge.dispute.created', 'needs_response'));
      mockInvoicePaymentsList.mockResolvedValue(renewalInvoicePayment);

      const response = await POST(makeRequest());

      expect(response.status).toBe(200);
      expect(mockInvoicePaymentsList).toHaveBeenCalledWith({
        payment: { type: 'payment_intent', payment_intent: 'pi_renewal' },
        limit: 1,
        expand: ['data.invoice'],
      });
      expect(mockSubscriptionsCancel).not.toHaveBeenCalled();
      expect(mockMutation.mock.calls[0][1]).toMatchObject({
        type: 'charge.dispute.created',
        stripeCustomerId: 'cus_sub',
        stripeSubscriptionId: 'sub_followup',
        stripePaymentIntentId: 'pi_renewal',
        stripeDisputeId: 'dp_1',
        disputeAction: 'pause',
        status: 'canceled',
      });
    });

    it.each(['warning_needs_response', 'warning_under_review'])(
      'ignores an inquiry (%s), which is not a chargeback',
      async (status) => {
        mockConstructEvent.mockReturnValue(disputeEvent('charge.dispute.created', status));
        mockInvoicePaymentsList.mockResolvedValue(renewalInvoicePayment);

        const response = await POST(makeRequest());

        expect(response.status).toBe(200);
        expect(mockMutation).not.toHaveBeenCalled();
        expect(mockSubscriptionsCancel).not.toHaveBeenCalled();
      },
    );

    it('pauses access when an inquiry escalates to a chargeback', async () => {
      mockConstructEvent.mockReturnValue(disputeEvent('charge.dispute.updated', 'needs_response'));
      mockInvoicePaymentsList.mockResolvedValue(renewalInvoicePayment);

      await POST(makeRequest());

      expect(mockMutation.mock.calls[0][1]).toMatchObject({ disputeAction: 'pause', stripeDisputeId: 'dp_1' });
    });

    it('acts on the current dispute status, not the one in a stale event', async () => {
      mockConstructEvent.mockReturnValue(
        createStripeEvent('charge.dispute.updated', {
          id: 'dp_1',
          payment_intent: 'pi_renewal',
          status: 'under_review',
        }),
      );
      mockDisputesRetrieve.mockResolvedValue({ id: 'dp_1', status: 'won', payment_intent: 'pi_renewal' });
      mockInvoicePaymentsList.mockResolvedValue(renewalInvoicePayment);

      await POST(makeRequest());

      expect(mockDisputesRetrieve).toHaveBeenCalledWith('dp_1');
      expect(mockMutation.mock.calls[0][1]).toMatchObject({ disputeAction: 'restore' });
    });

    it('restores the plan when the dispute is won', async () => {
      mockConstructEvent.mockReturnValue(disputeEvent('charge.dispute.closed', 'won'));
      mockInvoicePaymentsList.mockResolvedValue(renewalInvoicePayment);

      await POST(makeRequest());

      expect(mockSubscriptionsCancel).not.toHaveBeenCalled();
      expect(mockMutation.mock.calls[0][1]).toMatchObject({
        type: 'charge.dispute.closed',
        stripeSubscriptionId: 'sub_followup',
        disputeAction: 'restore',
      });
    });

    it('finalizes the revoke and cancels the Stripe subscription when the dispute is lost', async () => {
      mockConstructEvent.mockReturnValue(disputeEvent('charge.dispute.closed', 'lost'));
      mockInvoicePaymentsList.mockResolvedValue(renewalInvoicePayment);
      mockSubscriptionsRetrieve.mockResolvedValue({ id: 'sub_followup', status: 'active' });

      await POST(makeRequest());

      expect(mockSubscriptionsCancel).toHaveBeenCalledWith('sub_followup');
      expect(mockMutation.mock.calls[0][1]).toMatchObject({ disputeAction: 'finalize', status: 'canceled' });
    });

    it('ignores a closed inquiry', async () => {
      mockConstructEvent.mockReturnValue(disputeEvent('charge.dispute.closed', 'warning_closed'));
      mockInvoicePaymentsList.mockResolvedValue(renewalInvoicePayment);

      await POST(makeRequest());

      expect(mockMutation).not.toHaveBeenCalled();
    });

    function subscriptionRefund(latestInvoicePaymentIntent: string) {
      mockConstructEvent.mockReturnValue(
        createStripeEvent('charge.refunded', {
          id: 'ch_old',
          customer: 'cus_sub',
          payment_intent: 'pi_renewal',
          refunded: true,
        }),
      );
      mockSubscriptionsRetrieve.mockResolvedValue({
        id: 'sub_followup',
        status: 'active',
        latest_invoice: 'in_latest',
      });
      mockInvoicePaymentsList.mockImplementation(async (params: { invoice?: string }) =>
        params.invoice === 'in_latest'
          ? { data: [{ payment: { type: 'payment_intent', payment_intent: latestInvoicePaymentIntent } }] }
          : renewalInvoicePayment,
      );
    }

    it('keeps access when an older subscription invoice is fully refunded', async () => {
      subscriptionRefund('pi_current_period');

      const response = await POST(makeRequest());

      expect(response.status).toBe(200);
      expect(mockSubscriptionsCancel).not.toHaveBeenCalled();
      expect(mockMutation).not.toHaveBeenCalled();
    });

    it('cancels the subscription when the charge of the current period is fully refunded', async () => {
      subscriptionRefund('pi_renewal');

      await POST(makeRequest());

      expect(mockSubscriptionsCancel).toHaveBeenCalledWith('sub_followup');
      expect(mockMutation.mock.calls[0][1]).toMatchObject({
        type: 'charge.refunded',
        stripeSubscriptionId: 'sub_followup',
        status: 'canceled',
      });
    });

    it('does not cancel a Stripe subscription that is already canceled', async () => {
      mockConstructEvent.mockReturnValue(
        createStripeEvent('charge.refunded', {
          id: 'ch_sub_full',
          customer: 'cus_sub',
          payment_intent: 'pi_sub_checkout',
          refunded: true,
        }),
      );
      mockSessionsList.mockResolvedValue({ data: [{ id: 'cs_sub', subscription: 'sub_done', payment_link: null }] });
      mockSubscriptionsRetrieve.mockResolvedValue({ id: 'sub_done', status: 'canceled' });

      const response = await POST(makeRequest());

      expect(response.status).toBe(200);
      expect(mockSubscriptionsCancel).not.toHaveBeenCalled();
      expect(mockMutation.mock.calls[0][1]).toMatchObject({
        stripeCheckoutSessionId: 'cs_sub',
        stripeSubscriptionId: 'sub_done',
        status: 'canceled',
      });
    });

    it('ignores refunds of Payment Link sales, which grant no plan', async () => {
      mockConstructEvent.mockReturnValue(
        createStripeEvent('charge.refunded', {
          id: 'ch_coaching',
          customer: 'cus_coaching',
          payment_intent: 'pi_coaching',
          refunded: true,
        }),
      );
      mockSessionsList.mockResolvedValue({ data: [{ id: 'cs_link', subscription: null, payment_link: 'plink_1' }] });

      const response = await POST(makeRequest());

      expect(response.status).toBe(200);
      expect(mockMutation).not.toHaveBeenCalled();
    });

    it('acknowledges a refund it cannot map to any purchase', async () => {
      const consoleWarn = vi.spyOn(console, 'warn').mockImplementation(() => {});
      mockConstructEvent.mockReturnValue(
        createStripeEvent('charge.refunded', {
          id: 'ch_unknown',
          customer: 'cus_unknown',
          payment_intent: 'pi_unknown',
          refunded: true,
        }),
      );

      const response = await POST(makeRequest());

      expect(response.status).toBe(200);
      expect(mockMutation).not.toHaveBeenCalled();
      consoleWarn.mockRestore();
    });
  });

  it('should return 500 when Convex mutation throws', async () => {
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});
    const event = createStripeEvent('checkout.session.completed', {
      id: 'cs_err',
      customer: 'cus_err',
      metadata: { planCode: 'pro_3m_150' },
      line_items: { data: [] },
    });
    mockConstructEvent.mockReturnValue(event);
    mockMutation.mockRejectedValueOnce(new Error('Convex down'));

    const response = await POST(makeRequest());
    expect(response.status).toBe(500);
    // The mutation rolled back its own failed status, so the route records it apart.
    const failure = mockMutation.mock.calls.find(
      ([ref]) => getFunctionName(ref) === getFunctionName(api.billing.recordStripeEventFailure),
    );
    expect(failure?.[1]).toMatchObject({
      stripeEventId: 'evt_test_123',
      type: 'checkout.session.completed',
      rawPayload: 'test-body',
      error: 'Convex down',
    });
    consoleError.mockRestore();
  });

  it('should return 500 when Convex persists the event as failed', async () => {
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});
    const event = createStripeEvent('checkout.session.completed', {
      id: 'cs_failed_result',
      customer: 'cus_missing_mapping',
      metadata: { planCode: 'pro_3m_150' },
      line_items: { data: [] },
    });
    mockConstructEvent.mockReturnValue(event);
    mockMutation.mockResolvedValueOnce({ duplicate: false, status: 'failed' });

    const response = await POST(makeRequest());

    expect(response.status).toBe(500);
    consoleError.mockRestore();
  });

  it('should return 500 when Convex does not confirm persistence', async () => {
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});
    const event = createStripeEvent('checkout.session.completed', {
      id: 'cs_missing_result',
      customer: 'cus_missing_result',
      metadata: { planCode: 'pro_3m_150' },
      line_items: { data: [] },
    });
    mockConstructEvent.mockReturnValue(event);
    mockMutation.mockResolvedValueOnce(undefined);

    const response = await POST(makeRequest());

    expect(response.status).toBe(500);
    consoleError.mockRestore();
  });

  describe('purchase confirmation', () => {
    const paidSession = {
      id: 'cs_confirm',
      customer: 'cus_123',
      created: PAID_AT_S,
      payment_status: 'paid',
      payment_intent: 'pi_confirm',
      amount_total: 50_000,
      currency: 'eur',
      locale: null,
      metadata: { planCode: 'elite_3m_500', appUserId: 'user_1', locale: 'it' },
      customer_details: { email: 'buyer@example.com', name: 'Ana Buyer' },
      custom_fields: [{ key: 'immediatestart', type: 'dropdown', dropdown: { value: 'requested' } }],
      line_items: { data: [] },
    };

    beforeEach(() => {
      mockPaymentIntentsRetrieve.mockResolvedValue({ id: 'pi_confirm', latest_charge: null });
    });

    it('passes the order and the start request, dated at the payment event, without buyer identity', async () => {
      const event = createStripeEvent('checkout.session.completed', paidSession);
      mockConstructEvent.mockReturnValue(event);

      const response = await POST(makeRequest());

      expect(response.status).toBe(200);
      expect(mockMutation.mock.calls[0][1].purchaseConfirmation).toEqual({
        locale: 'it',
        amountTotal: 50_000,
        currency: 'eur',
        immediateStartRequested: true,
        paidAt: event.created * 1000,
      });
    });

    it('passes one for the monthly follow-up plan too', async () => {
      mockConstructEvent.mockReturnValue(
        createStripeEvent('checkout.session.completed', {
          ...paidSession,
          amount_total: 1_999,
          metadata: { planCode: 'followup_monthly_1999', appUserId: 'user_1' },
        }),
      );

      await POST(makeRequest());

      expect(mockMutation.mock.calls[0][1].purchaseConfirmation).toMatchObject({ amountTotal: 1_999 });
    });

    it('passes none for a plan without a confirmation email', async () => {
      mockConstructEvent.mockReturnValue(
        createStripeEvent('checkout.session.completed', {
          ...paidSession,
          metadata: { planCode: 'elite_6m_1500', appUserId: 'user_1' },
        }),
      );

      await POST(makeRequest());

      expect(mockMutation.mock.calls[0][1].purchaseConfirmation).toBeUndefined();
    });
  });
});
