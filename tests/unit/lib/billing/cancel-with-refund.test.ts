import { describe, it, expect, vi, beforeEach } from 'vitest';
import type Stripe from 'stripe';
import type { ConvexHttpClient } from 'convex/browser';
import { cancelSubscriptionWithRefund } from '@/lib/billing/cancel-with-refund';

const SUB_ID = 'billing_sub_1';

function makeStripe() {
  return {
    checkout: { sessions: { retrieve: vi.fn() } },
    subscriptions: { retrieve: vi.fn(), cancel: vi.fn().mockResolvedValue({}) },
    invoicePayments: { list: vi.fn().mockResolvedValue({ data: [] }) },
    refunds: { create: vi.fn().mockResolvedValue({ id: 're_1' }), list: vi.fn().mockResolvedValue({ data: [] }) },
  };
}

function makeConvex(target: Record<string, unknown>) {
  return {
    query: vi.fn().mockResolvedValue(target),
    mutation: vi.fn().mockResolvedValue({ success: true }),
  };
}

async function run(
  stripe: ReturnType<typeof makeStripe>,
  convex: ReturnType<typeof makeConvex>,
  options?: Parameters<typeof cancelSubscriptionWithRefund>[3],
) {
  return cancelSubscriptionWithRefund(
    convex as unknown as ConvexHttpClient,
    stripe as unknown as Stripe,
    SUB_ID as never,
    options,
  );
}

describe('cancelSubscriptionWithRefund', () => {
  let stripe: ReturnType<typeof makeStripe>;

  beforeEach(() => {
    stripe = makeStripe();
  });

  it('refunds a paid one-off checkout and revokes the plan', async () => {
    const convex = makeConvex({ stripeCheckoutSessionId: 'cs_paid' });
    stripe.checkout.sessions.retrieve.mockResolvedValue({ id: 'cs_paid', payment_intent: 'pi_paid', invoice: null });

    const result = await run(stripe, convex);

    expect(stripe.refunds.create).toHaveBeenCalledWith(
      { payment_intent: 'pi_paid', reason: 'requested_by_customer', metadata: { subscriptionId: SUB_ID } },
      { idempotencyKey: `withdrawal-refund:${SUB_ID}` },
    );
    expect(convex.mutation).toHaveBeenCalledOnce();
    expect(convex.mutation.mock.calls[0][1]).toEqual({ subscriptionId: SUB_ID, refundId: 're_1' });
    expect(result).toMatchObject({ refundId: 're_1', stripeSubscriptionCanceled: false });
  });

  it('refunds only the amount the admin confirmed and still revokes the plan (art. 108.4)', async () => {
    const convex = makeConvex({ stripeCheckoutSessionId: 'cs_paid', withdrawalRequestId: 'wr_1' });
    stripe.checkout.sessions.retrieve.mockResolvedValue({ id: 'cs_paid', payment_intent: 'pi_paid', invoice: null });
    stripe.refunds.create.mockResolvedValue({ id: 're_part', amount: 9_000 });

    const result = await run(stripe, convex, { amountCents: 9_000, noticeAt: 1_700_000_000_000, note: 'by email' });

    // A double click or a retry with the same amount cannot refund twice.
    expect(stripe.refunds.create).toHaveBeenCalledWith(
      {
        payment_intent: 'pi_paid',
        amount: 9_000,
        reason: 'requested_by_customer',
        metadata: { subscriptionId: SUB_ID, withdrawalRequestId: 'wr_1' },
      },
      { idempotencyKey: `withdrawal-refund:${SUB_ID}` },
    );
    expect(convex.query.mock.calls[0][1]).toEqual({ subscriptionId: SUB_ID, noticeAt: 1_700_000_000_000 });
    expect(convex.mutation.mock.calls[0][1]).toEqual({
      subscriptionId: SUB_ID,
      noticeAt: 1_700_000_000_000,
      refundAmountCents: 9_000,
      refundId: 're_part',
      note: 'by email',
    });
    expect(result).toMatchObject({ refundId: 're_part', refundAmountCents: 9_000 });
  });

  it('reuses the refund a previous attempt already made for this withdrawal and finishes the Convex side', async () => {
    const convex = makeConvex({ stripeCheckoutSessionId: 'cs_paid', withdrawalRequestId: 'wr_1' });
    stripe.checkout.sessions.retrieve.mockResolvedValue({ id: 'cs_paid', payment_intent: 'pi_paid', invoice: null });
    stripe.refunds.list.mockResolvedValue({
      data: [
        { id: 're_other', amount: 500, status: 'succeeded', metadata: {} },
        { id: 're_done', amount: 9_000, status: 'succeeded', metadata: { subscriptionId: SUB_ID } },
      ],
    });

    // The admin retries with a different amount after the Convex step failed.
    const result = await run(stripe, convex, { amountCents: 8_000 });

    expect(stripe.refunds.list).toHaveBeenCalledWith({ payment_intent: 'pi_paid', limit: 100 });
    expect(stripe.refunds.create).not.toHaveBeenCalled();
    expect(convex.mutation.mock.calls[0][1]).toEqual({
      subscriptionId: SUB_ID,
      refundAmountCents: 9_000,
      refundId: 're_done',
    });
    expect(result).toMatchObject({ refundId: 're_done', refundAmountCents: 9_000 });
  });

  it('finishes a refund the webhook already recorded (made in the Dashboard) without refunding again', async () => {
    const convex = makeConvex({
      stripeCheckoutSessionId: 'cs_paid',
      stripeRefund: { refundId: 're_dash', amountCents: 3_000 },
    });
    stripe.checkout.sessions.retrieve.mockResolvedValue({ id: 'cs_paid', payment_intent: 'pi_paid', invoice: null });

    const result = await run(stripe, convex, { amountCents: 5_000, note: 'Dashboard' });

    expect(stripe.refunds.create).not.toHaveBeenCalled();
    expect(convex.mutation.mock.calls[0][1]).toEqual({
      subscriptionId: SUB_ID,
      refundAmountCents: 3_000,
      refundId: 're_dash',
      note: 'Dashboard',
    });
    expect(result).toMatchObject({ refundId: 're_dash', refundAmountCents: 3_000 });
  });

  it('ignores a failed earlier refund and refunds again', async () => {
    const convex = makeConvex({ stripeCheckoutSessionId: 'cs_paid' });
    stripe.checkout.sessions.retrieve.mockResolvedValue({ id: 'cs_paid', payment_intent: 'pi_paid', invoice: null });
    stripe.refunds.list.mockResolvedValue({
      data: [{ id: 're_failed', amount: 15_000, status: 'failed', metadata: { subscriptionId: SUB_ID } }],
    });

    await run(stripe, convex);

    expect(stripe.refunds.create).toHaveBeenCalledOnce();
  });

  it('refunds nothing for a zero amount (service fully used) and still revokes', async () => {
    const convex = makeConvex({ stripeCheckoutSessionId: 'cs_paid' });
    stripe.checkout.sessions.retrieve.mockResolvedValue({ id: 'cs_paid', payment_intent: 'pi_paid', invoice: null });

    await run(stripe, convex, { amountCents: 0 });

    expect(stripe.refunds.create).not.toHaveBeenCalled();
    expect(convex.mutation.mock.calls[0][1]).toEqual({ subscriptionId: SUB_ID, refundAmountCents: 0 });
  });

  it('cancels the Stripe subscription and refunds its first invoice', async () => {
    const convex = makeConvex({ stripeCheckoutSessionId: 'cs_sub', stripeSubscriptionId: 'sub_followup' });
    stripe.subscriptions.retrieve.mockResolvedValue({ id: 'sub_followup', status: 'active' });
    stripe.checkout.sessions.retrieve.mockResolvedValue({ id: 'cs_sub', payment_intent: null, invoice: 'in_first' });
    stripe.invoicePayments.list.mockResolvedValue({
      data: [{ payment: { type: 'payment_intent', payment_intent: 'pi_first' } }],
    });

    const result = await run(stripe, convex);

    expect(stripe.subscriptions.cancel).toHaveBeenCalledWith('sub_followup');
    expect(stripe.invoicePayments.list).toHaveBeenCalledWith({ invoice: 'in_first', limit: 1 });
    expect(stripe.refunds.create.mock.calls[0][0]).toMatchObject({ payment_intent: 'pi_first' });
    expect(convex.mutation).toHaveBeenCalledOnce();
    expect(result).toMatchObject({ refundId: 're_1', stripeSubscriptionCanceled: true });
  });

  it("refunds the subscription's latest invoice when the row has no checkout session", async () => {
    const convex = makeConvex({ stripeSubscriptionId: 'sub_1' });
    stripe.subscriptions.retrieve.mockResolvedValue({ id: 'sub_1', status: 'active', latest_invoice: 'in_1' });
    stripe.invoicePayments.list.mockResolvedValue({
      data: [{ payment: { type: 'payment_intent', payment_intent: 'pi_1' } }],
    });

    const result = await run(stripe, convex);

    expect(stripe.checkout.sessions.retrieve).not.toHaveBeenCalled();
    expect(stripe.subscriptions.retrieve).toHaveBeenCalledWith('sub_1');
    expect(stripe.invoicePayments.list).toHaveBeenCalledWith({ invoice: 'in_1', limit: 1 });
    expect(stripe.refunds.create.mock.calls[0][0]).toEqual({
      payment_intent: 'pi_1',
      reason: 'requested_by_customer',
      metadata: { subscriptionId: SUB_ID },
    });
    expect(stripe.subscriptions.cancel).toHaveBeenCalledWith('sub_1');
    expect(convex.mutation).toHaveBeenCalledOnce();
    expect(result).toEqual({ refundId: 're_1', refundAmountCents: undefined, stripeSubscriptionCanceled: true });
  });

  it('revokes a manually provisioned plan with no Stripe ids without calling Stripe', async () => {
    const convex = makeConvex({ stripeCheckoutSessionId: undefined, stripeSubscriptionId: undefined });

    const result = await run(stripe, convex);

    expect(stripe.checkout.sessions.retrieve).not.toHaveBeenCalled();
    expect(stripe.subscriptions.retrieve).not.toHaveBeenCalled();
    expect(stripe.refunds.create).not.toHaveBeenCalled();
    expect(stripe.subscriptions.cancel).not.toHaveBeenCalled();
    expect(convex.mutation).toHaveBeenCalledOnce();
    expect(convex.mutation.mock.calls[0][1]).toEqual({ subscriptionId: SUB_ID });
    expect(result).toEqual({ refundId: undefined, refundAmountCents: undefined, stripeSubscriptionCanceled: false });
  });

  it('revokes a fully discounted checkout without a refund', async () => {
    const convex = makeConvex({ stripeCheckoutSessionId: 'cs_voucher' });
    stripe.checkout.sessions.retrieve.mockResolvedValue({ id: 'cs_voucher', payment_intent: null, invoice: null });

    const result = await run(stripe, convex);

    expect(stripe.refunds.create).not.toHaveBeenCalled();
    expect(convex.mutation).toHaveBeenCalledOnce();
    expect(result.refundId).toBeUndefined();
  });

  it('still revokes when the charge was already refunded in Stripe', async () => {
    const convex = makeConvex({ stripeCheckoutSessionId: 'cs_paid' });
    stripe.checkout.sessions.retrieve.mockResolvedValue({ id: 'cs_paid', payment_intent: 'pi_paid', invoice: null });
    stripe.refunds.create.mockRejectedValue(
      Object.assign(new Error('already refunded'), { code: 'charge_already_refunded' }),
    );

    await run(stripe, convex);

    expect(convex.mutation).toHaveBeenCalledOnce();
  });

  it('completes a retry when Stripe reports the subscription already canceled', async () => {
    const convex = makeConvex({ stripeCheckoutSessionId: 'cs_sub', stripeSubscriptionId: 'sub_followup' });
    stripe.checkout.sessions.retrieve.mockResolvedValue({ id: 'cs_sub', payment_intent: 'pi_first', invoice: null });
    stripe.refunds.create.mockRejectedValue(
      Object.assign(new Error('already refunded'), { code: 'charge_already_refunded' }),
    );
    // The first read still saw it live; the refund webhook canceled it before our call.
    stripe.subscriptions.retrieve
      .mockResolvedValueOnce({ id: 'sub_followup', status: 'active' })
      .mockResolvedValueOnce({ id: 'sub_followup', status: 'canceled' });
    stripe.subscriptions.cancel.mockRejectedValue(
      Object.assign(new Error('This subscription is already canceled'), { type: 'StripeInvalidRequestError' }),
    );

    const result = await run(stripe, convex);

    expect(convex.mutation).toHaveBeenCalledOnce();
    expect(result).toMatchObject({ stripeSubscriptionCanceled: false });
  });

  it('keeps the plan when canceling the Stripe subscription fails for another reason', async () => {
    const convex = makeConvex({ stripeCheckoutSessionId: 'cs_sub', stripeSubscriptionId: 'sub_followup' });
    stripe.checkout.sessions.retrieve.mockResolvedValue({ id: 'cs_sub', payment_intent: 'pi_first', invoice: null });
    stripe.subscriptions.retrieve.mockResolvedValue({ id: 'sub_followup', status: 'active' });
    stripe.subscriptions.cancel.mockRejectedValue(new Error('Stripe down'));

    await expect(run(stripe, convex)).rejects.toThrow('Stripe down');
    expect(convex.mutation).not.toHaveBeenCalled();
  });

  it('leaves the plan untouched when the Stripe refund fails', async () => {
    const convex = makeConvex({ stripeCheckoutSessionId: 'cs_paid' });
    stripe.checkout.sessions.retrieve.mockResolvedValue({ id: 'cs_paid', payment_intent: 'pi_paid', invoice: null });
    stripe.refunds.create.mockRejectedValue(new Error('Stripe down'));

    await expect(run(stripe, convex)).rejects.toThrow('Stripe down');
    expect(convex.mutation).not.toHaveBeenCalled();
  });

  it('does nothing in Stripe when the subscription is outside the refund window', async () => {
    const convex = makeConvex({});
    convex.query.mockRejectedValue(new Error('Refund window expired.'));

    await expect(run(stripe, convex)).rejects.toThrow('Refund window expired');
    expect(stripe.refunds.create).not.toHaveBeenCalled();
    expect(stripe.subscriptions.cancel).not.toHaveBeenCalled();
    expect(convex.mutation).not.toHaveBeenCalled();
  });
});
