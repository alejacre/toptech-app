import type Stripe from 'stripe';
import type { ConvexHttpClient } from 'convex/browser';
import { api } from '../../../convex/_generated/api';
import type { Id } from '../../../convex/_generated/dataModel';
import { idOf } from '../../../convex/lib/billingEventSummary';
import { cancelStripeSubscriptionIfLive, invoicePaymentIntent } from './payment-entitlement';

export interface CancelWithRefundResult {
  refundId?: string;
  /** What Stripe refunded, in minor units, when it says so. */
  refundAmountCents?: number;
  stripeSubscriptionCanceled: boolean;
}

export interface CancelWithRefundOptions {
  /**
   * Refund only this much, in minor units (after a session: the price minus
   * 120 € per session held, TRLGDCU art. 108.4); 0 refunds nothing. Absent: the full payment.
   */
  amountCents?: number;
  /** When a withdrawal sent by email arrived (ms). Ignored once the app recorded one. */
  noticeAt?: number;
  note?: string;
}

/** The PaymentIntent that paid for the purchase; undefined when nothing was charged (100% voucher). */
async function findPaymentIntent(
  stripe: Stripe,
  target: { stripeCheckoutSessionId?: string; stripeSubscriptionId?: string },
): Promise<string | undefined> {
  if (target.stripeCheckoutSessionId) {
    const session = await stripe.checkout.sessions.retrieve(target.stripeCheckoutSessionId);
    const paymentIntent = idOf(session.payment_intent);
    if (paymentIntent) return paymentIntent;
    const invoiceId = idOf(session.invoice);
    return invoiceId ? invoicePaymentIntent(stripe, invoiceId) : undefined;
  }
  if (target.stripeSubscriptionId) {
    const subscription = await stripe.subscriptions.retrieve(target.stripeSubscriptionId);
    const invoiceId = idOf(subscription.latest_invoice);
    return invoiceId ? invoicePaymentIntent(stripe, invoiceId) : undefined;
  }
  return undefined;
}

function isAlreadyRefunded(error: unknown): boolean {
  return (error as { code?: string } | null)?.code === 'charge_already_refunded';
}

/**
 * Admin "cancel with refund" after a withdrawal: refund the payment (in full,
 * or the amount the admin confirmed), stop the Stripe subscription so it never
 * renews, then revoke the plan in Convex and mark the withdrawal refunded,
 * partial refunds included. Stripe goes first so a Stripe failure leaves the
 * plan untouched and the admin can retry; the Convex query and mutation both
 * enforce the admin role and the withdrawal deadlines, counted from the notice.
 */
export async function cancelSubscriptionWithRefund(
  convex: ConvexHttpClient,
  stripe: Stripe,
  subscriptionId: Id<'billingSubscriptions'>,
  options: CancelWithRefundOptions = {},
): Promise<CancelWithRefundResult> {
  const { amountCents, noticeAt, note } = options;
  if (amountCents !== undefined && (!Number.isInteger(amountCents) || amountCents < 0)) {
    throw new Error('amountCents must be a whole number of cents, 0 or more');
  }
  const notice = noticeAt === undefined ? {} : { noticeAt };
  const target = await convex.query(api.admin.getRefundTarget, { subscriptionId, ...notice });

  let refundId: string | undefined;
  let refundAmountCents: number | undefined;
  // The webhook already recorded a refund of this withdrawal (e.g. one made in
  // the Stripe Dashboard): finish the Convex side with it, never refund again.
  if (target.stripeRefund) {
    refundId = target.stripeRefund.refundId;
    refundAmountCents = target.stripeRefund.amountCents;
  }
  const paymentIntent = amountCents === 0 || target.stripeRefund ? undefined : await findPaymentIntent(stripe, target);
  if (paymentIntent) {
    // A previous attempt may have refunded in Stripe and then failed in
    // Convex: reuse that refund (tagged with this purchase) instead of
    // refunding again, whatever amount the retry asks for.
    const previous = (await stripe.refunds.list({ payment_intent: paymentIntent, limit: 100 })).data.find(
      (refund) =>
        refund.metadata?.subscriptionId === subscriptionId &&
        refund.status !== 'failed' &&
        refund.status !== 'canceled',
    );
    if (previous) {
      refundId = previous.id;
      refundAmountCents = previous.amount;
    } else {
      try {
        // One key per purchase: Stripe replays the first request for 24 h, so
        // a double click cannot create a second refund. A full refund of an
        // already refunded charge is rejected below and counts as done.
        const refund = await stripe.refunds.create(
          {
            payment_intent: paymentIntent,
            ...(amountCents !== undefined && { amount: amountCents }),
            reason: 'requested_by_customer',
            metadata: {
              subscriptionId,
              ...(target.withdrawalRequestId && { withdrawalRequestId: target.withdrawalRequestId }),
            },
          },
          { idempotencyKey: `withdrawal-refund:${subscriptionId}` },
        );
        refundId = refund.id;
        refundAmountCents = refund.amount ?? amountCents;
      } catch (error) {
        if (!isAlreadyRefunded(error)) throw error;
      }
    }
  }

  const stripeSubscriptionCanceled = target.stripeSubscriptionId
    ? await cancelStripeSubscriptionIfLive(stripe, target.stripeSubscriptionId)
    : false;

  await convex.mutation(api.admin.adminCancelWithRefund, {
    subscriptionId,
    ...notice,
    ...(amountCents === 0 && !refundId && !target.stripeRefund
      ? { refundAmountCents: 0 }
      : refundAmountCents !== undefined && { refundAmountCents }),
    ...(refundId && { refundId }),
    ...(note && { note }),
  });

  return {
    refundId,
    refundAmountCents: amountCents === 0 && !refundId && !target.stripeRefund ? 0 : refundAmountCents,
    stripeSubscriptionCanceled,
  };
}
