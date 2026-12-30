import type Stripe from 'stripe';
import type { DisputeAction } from '../../../convex/lib/validators';
import { idOf } from '../../../convex/lib/billingEventSummary';

export type { DisputeAction };

/** The app purchase a Stripe payment paid for. */
export interface PaidEntitlement {
  stripeCustomerId?: string;
  stripeCheckoutSessionId?: string;
  stripeSubscriptionId?: string;
}

/**
 * Map a PaymentIntent back to the app purchase it paid for: the checkout
 * session (first payment of any plan) or, for a subscription renewal, the
 * invoice's subscription. Payment Link sales grant no plan and return null,
 * as do payments that match neither.
 */
export async function findEntitlementForPaymentIntent(
  stripe: Stripe,
  paymentIntentId: string,
): Promise<PaidEntitlement | null> {
  const sessions = await stripe.checkout.sessions.list({ payment_intent: paymentIntentId, limit: 1 });
  const session = sessions.data[0];
  if (session) {
    if (session.payment_link) return null;
    return {
      stripeCustomerId: idOf(session.customer),
      stripeCheckoutSessionId: session.id,
      stripeSubscriptionId: idOf(session.subscription),
    };
  }

  const payments = await stripe.invoicePayments.list({
    payment: { type: 'payment_intent', payment_intent: paymentIntentId },
    limit: 1,
    expand: ['data.invoice'],
  });
  const invoice = payments.data[0]?.invoice;
  if (!invoice || typeof invoice === 'string' || 'deleted' in invoice) return null;
  const subscriptionId = idOf(invoice.parent?.subscription_details?.subscription);
  if (!subscriptionId) return null;
  return { stripeCustomerId: idOf(invoice.customer), stripeSubscriptionId: subscriptionId };
}

function isEnded(subscription: Stripe.Subscription): boolean {
  return subscription.status === 'canceled' || subscription.status === 'incomplete_expired';
}

/** Stop future renewals; a subscription that already ended is left alone. */
export async function cancelStripeSubscriptionIfLive(stripe: Stripe, subscriptionId: string): Promise<boolean> {
  const subscription = await stripe.subscriptions.retrieve(subscriptionId);
  if (isEnded(subscription)) return false;
  try {
    await stripe.subscriptions.cancel(subscriptionId);
  } catch (error) {
    // A concurrent refund webhook or admin retry may cancel it between the
    // read and the cancel; an already-ended subscription is the goal.
    if (isEnded(await stripe.subscriptions.retrieve(subscriptionId))) return false;
    throw error;
  }
  return true;
}

/** The PaymentIntent that paid an invoice; undefined when nothing was charged. */
export async function invoicePaymentIntent(stripe: Stripe, invoiceId: string): Promise<string | undefined> {
  const payments = await stripe.invoicePayments.list({ invoice: invoiceId, limit: 1 });
  const payment = payments.data[0]?.payment;
  return payment?.type === 'payment_intent' ? idOf(payment.payment_intent) : undefined;
}

/** True when the payment was fully refunded, so it must not grant a plan. */
export async function isPaymentRefunded(stripe: Stripe, paymentIntentId: string): Promise<boolean> {
  const paymentIntent = await stripe.paymentIntents.retrieve(paymentIntentId, { expand: ['latest_charge'] });
  const charge = paymentIntent.latest_charge;
  return !!charge && typeof charge !== 'string' && charge.refunded;
}

/**
 * True when the payment paid the subscription's latest invoice, i.e. the
 * current billing period. A subscription without a readable latest invoice
 * counts as current, so an unclear refund still ends the plan.
 */
export async function isLatestSubscriptionPayment(
  stripe: Stripe,
  subscriptionId: string,
  paymentIntentId: string,
): Promise<boolean> {
  const subscription = await stripe.subscriptions.retrieve(subscriptionId);
  const latestInvoiceId = idOf(subscription.latest_invoice);
  if (!latestInvoiceId) return true;
  const latestPaymentIntent = await invoicePaymentIntent(stripe, latestInvoiceId);
  return !latestPaymentIntent || latestPaymentIntent === paymentIntentId;
}

/**
 * Chargeback policy by dispute status. Inquiries (`warning_*`) are not
 * chargebacks and change nothing; an open chargeback pauses access; `won`
 * (or `prevented`) restores it; `lost` makes the revoke final.
 */
export function disputeActionFor(status: Stripe.Dispute.Status): DisputeAction | null {
  switch (status) {
    case 'needs_response':
    case 'under_review':
      return 'pause';
    case 'won':
    case 'prevented':
      return 'restore';
    case 'lost':
      return 'finalize';
    default:
      return null;
  }
}
