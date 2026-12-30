import { v, type Infer } from 'convex/values';

/**
 * What `billingEvents` keeps from a Stripe webhook once it is processed: object
 * IDs and amounts for accounting, coupon stats and support lookups. Customer
 * name, email, address, phone and card details are never copied.
 */
export const billingEventSummaryValidator = v.object({
  objectId: v.optional(v.string()),
  customerId: v.optional(v.string()),
  subscriptionId: v.optional(v.string()),
  checkoutSessionId: v.optional(v.string()),
  invoiceId: v.optional(v.string()),
  paymentIntentId: v.optional(v.string()),
  planCode: v.optional(v.string()),
  appUserId: v.optional(v.string()),
  promotionCodeId: v.optional(v.string()),
  couponId: v.optional(v.string()),
  amountSubtotal: v.optional(v.number()),
  amountTotal: v.optional(v.number()),
  amountDiscount: v.optional(v.number()),
  currency: v.optional(v.string()),
});

export type BillingEventSummary = Infer<typeof billingEventSummaryValidator>;

function asRecord(value: unknown): Record<string, unknown> | undefined {
  return typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : undefined;
}

/** The id of a Stripe reference, expanded (`{ id }`) or not (the id itself). */
export function idOf(value: unknown): string | undefined {
  if (typeof value === 'string') return value;
  const id = asRecord(value)?.id;
  return typeof id === 'string' ? id : undefined;
}

/**
 * A checkout Stripe recorded as a 100% voucher: a positive subtotal, nothing
 * charged and a discount covering it. A zero-total session with no positive
 * subtotal is not a voucher redemption.
 */
export function isFullDiscount(amounts: { subtotal: number; total: number; discount: number }): boolean {
  return amounts.subtotal > 0 && amounts.total === 0 && amounts.discount >= amounts.subtotal;
}

function str(value: unknown): string | undefined {
  return typeof value === 'string' ? value : undefined;
}

function num(value: unknown): number | undefined {
  return typeof value === 'number' ? value : undefined;
}

/** Summary of a raw Stripe event body, or undefined when it cannot be parsed. */
export function summarizeStripePayload(rawPayload: string | undefined): BillingEventSummary | undefined {
  if (!rawPayload) return undefined;
  let event: Record<string, unknown> | undefined;
  try {
    event = asRecord(JSON.parse(rawPayload));
  } catch {
    return undefined;
  }
  const object = asRecord(asRecord(event?.data)?.object);
  if (!object) return undefined;

  const kind = str(object.object);
  const metadata = asRecord(object.metadata);
  const firstDiscount = asRecord(Array.isArray(object.discounts) ? object.discounts[0] : undefined);
  const objectId = str(object.id);
  const summary: BillingEventSummary = {
    objectId,
    customerId: idOf(object.customer),
    subscriptionId: kind === 'subscription' ? objectId : idOf(object.subscription),
    checkoutSessionId: kind === 'checkout.session' ? objectId : undefined,
    invoiceId: kind === 'invoice' ? objectId : idOf(object.invoice),
    paymentIntentId: kind === 'payment_intent' ? objectId : idOf(object.payment_intent),
    planCode: str(metadata?.planCode),
    appUserId: str(metadata?.appUserId),
    promotionCodeId: idOf(firstDiscount?.promotion_code),
    couponId: idOf(firstDiscount?.coupon),
    amountSubtotal: num(object.amount_subtotal),
    amountTotal: num(object.amount_total) ?? num(object.amount_due) ?? num(object.amount),
    amountDiscount: num(asRecord(object.total_details)?.amount_discount),
    currency: str(object.currency),
  };
  return Object.fromEntries(Object.entries(summary).filter(([, value]) => value !== undefined)) as BillingEventSummary;
}
