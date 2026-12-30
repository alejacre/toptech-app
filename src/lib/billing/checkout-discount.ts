import type Stripe from 'stripe';
import { idOf, isFullDiscount } from '../../../convex/lib/billingEventSummary';

export interface FullDiscountRedemption {
  amountDiscount: number;
  currency?: string;
  promotionCodeId?: string;
}

/** Compact voucher metadata, only when Stripe confirms a 100% discount (`isFullDiscount`). */
export function getFullDiscountRedemption(
  session: Pick<
    Stripe.Checkout.Session,
    'amount_subtotal' | 'amount_total' | 'currency' | 'discounts' | 'total_details'
  >,
): FullDiscountRedemption | undefined {
  const amountDiscount = session.total_details?.amount_discount ?? 0;
  const amounts = {
    subtotal: session.amount_subtotal ?? 0,
    total: session.amount_total ?? 0,
    discount: amountDiscount,
  };
  if (!isFullDiscount(amounts)) return undefined;

  const promotionCodeId = idOf(session.discounts?.[0]?.promotion_code);
  return {
    amountDiscount,
    ...(session.currency && { currency: session.currency }),
    ...(promotionCodeId && { promotionCodeId }),
  };
}
