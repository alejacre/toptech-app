// @vitest-environment node
import { describe, expect, it } from 'vitest';
import type Stripe from 'stripe';
import { getFullDiscountRedemption } from '@/lib/billing/checkout-discount';

function session(overrides: Partial<Stripe.Checkout.Session> = {}): Stripe.Checkout.Session {
  return {
    amount_subtotal: 15_000,
    amount_total: 0,
    currency: 'eur',
    discounts: [{ coupon: null, promotion_code: 'promo_full' }],
    total_details: { amount_discount: 15_000, amount_shipping: 0, amount_tax: 0 },
    ...overrides,
  } as Stripe.Checkout.Session;
}

describe('getFullDiscountRedemption', () => {
  it('returns compact metadata for a fully discounted checkout', () => {
    expect(getFullDiscountRedemption(session())).toEqual({
      amountDiscount: 15_000,
      currency: 'eur',
      promotionCodeId: 'promo_full',
    });
  });

  it('ignores partial discounts', () => {
    expect(
      getFullDiscountRedemption(
        session({ amount_total: 10_000, total_details: { amount_discount: 5_000, amount_shipping: 0, amount_tax: 0 } }),
      ),
    ).toBeUndefined();
  });

  it('does not treat an intrinsically free checkout as a voucher redemption', () => {
    expect(
      getFullDiscountRedemption(
        session({
          amount_subtotal: 0,
          amount_total: 0,
          total_details: { amount_discount: 0, amount_shipping: 0, amount_tax: 0 },
        }),
      ),
    ).toBeUndefined();
  });
});
