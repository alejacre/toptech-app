import type Stripe from 'stripe';
import { IMMEDIATE_START_FIELD_KEY } from '@/lib/billing/immediate-start';
import { TOOLS_CONTRACT_VERSION } from '../../../convex/lib/coachingSessions';
import {
  isPurchaseConfirmationPlan,
  PURCHASE_CONFIRMATION_LOCALES,
  type PurchaseConfirmationArg,
  type PurchaseConfirmationLocale,
} from '../../../convex/lib/validators';

function isLocale(value: string | null | undefined): value is PurchaseConfirmationLocale {
  return (PURCHASE_CONFIRMATION_LOCALES as readonly (string | null | undefined)[]).includes(value);
}

/**
 * When the money moved: the charge time when the session has its payment
 * expanded, else `fallbackMs` (the webhook's event time: a paid
 * checkout.session.completed or async_payment_succeeded is emitted when the
 * payment lands), else the session creation (a fully discounted checkout that
 * charged nothing). Never the processing time, so a late verify cannot add days.
 */
export function checkoutPaidAt(session: Stripe.Checkout.Session, fallbackMs?: number): number {
  const paymentIntent = session.payment_intent;
  const charge = paymentIntent && typeof paymentIntent !== 'string' ? paymentIntent.latest_charge : null;
  const chargedAt = charge && typeof charge !== 'string' ? charge.created : undefined;
  if (chargedAt !== undefined) return chargedAt * 1000;
  return fallbackMs ?? session.created * 1000;
}

/**
 * What the purchase confirmation email needs (TRLGDCU art. 98.7-98.8), read
 * from a paid checkout session by the webhook and verify-session alike. No
 * buyer identity: Convex sends to the account's own address. Nothing for
 * plans without a confirmation.
 */
export function getPurchaseConfirmation(
  session: Stripe.Checkout.Session,
  planCode: string,
  paidAt: number,
): PurchaseConfirmationArg | undefined {
  if (!isPurchaseConfirmationPlan(planCode)) return undefined;

  const locale = [session.metadata?.locale, session.locale].find(isLocale);
  const startField = session.custom_fields?.find((field) => field.key === IMMEDIATE_START_FIELD_KEY);

  // Only the server's own stamp counts: anything else reads as the old contract.
  const contractVersion =
    session.metadata?.contractVersion === TOOLS_CONTRACT_VERSION ? TOOLS_CONTRACT_VERSION : undefined;

  return {
    ...(locale && { locale }),
    ...(contractVersion && { contractVersion }),
    ...(typeof session.amount_total === 'number' && { amountTotal: session.amount_total }),
    ...(session.currency && { currency: session.currency }),
    immediateStartRequested: startField?.dropdown?.value === 'requested',
    paidAt,
  };
}
