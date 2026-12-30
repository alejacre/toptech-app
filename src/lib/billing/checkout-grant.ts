import type Stripe from 'stripe';
import { getFullDiscountRedemption } from './checkout-discount';
import { idOf } from '../../../convex/lib/billingEventSummary';
import { getPurchaseConfirmation } from './purchase-confirmation';
import {
  computeOneOffPeriodEnd,
  parsePlanCode,
  resolvePlanCodeFromPriceId,
  type WebhookPlanCode,
} from './resolve-plan-code';

/** The plan a checkout sold: its metadata, else its first line's price; undefined when neither is one of ours. */
export function checkoutPlanCode(session: Stripe.Checkout.Session): WebhookPlanCode | undefined {
  return (
    parsePlanCode(session.metadata?.planCode) ?? resolvePlanCodeFromPriceId(session.line_items?.data?.[0]?.price?.id)
  );
}

/**
 * What `billing.processStripeWebhook` needs to grant a paid checkout, for the
 * webhook and verify-session alike. `paidAt` is when the money moved
 * (`checkoutPaidAt`): a one-off plan's days count from it.
 */
export function checkoutGrant(session: Stripe.Checkout.Session, planCode: WebhookPlanCode, paidAt: number) {
  return {
    stripeCustomerId: idOf(session.customer),
    stripeSubscriptionId: idOf(session.subscription),
    stripeCheckoutSessionId: session.id,
    stripePaymentIntentId: idOf(session.payment_intent),
    planCode,
    status: 'active' as const,
    currentPeriodEnd: computeOneOffPeriodEnd(planCode, paidAt),
    voucherRedemption: getFullDiscountRedemption(session),
    purchaseConfirmation: getPurchaseConfirmation(session, planCode, paidAt),
  };
}
