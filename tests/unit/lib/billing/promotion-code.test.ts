// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';
import type Stripe from 'stripe';
import { normalizePromoCode, resolvePromotionCode } from '@/lib/billing/promotion-code';

const NOW = Date.UTC(2026, 11, 1);
const PRICE = { id: 'price_pro', product: 'prod_pro', unit_amount: 15_000, currency: 'eur' } as Stripe.Price;

function promo(overrides: Record<string, unknown> = {}, coupon: Record<string, unknown> = {}) {
  return {
    id: 'promo_cyber',
    active: true,
    expires_at: Math.floor(NOW / 1000) + 3600,
    max_redemptions: null,
    times_redeemed: 0,
    customer: null,
    restrictions: { first_time_transaction: false, minimum_amount: null, minimum_amount_currency: null },
    // Stripe's shape with the coupon and its applies_to expanded: percent coupons carry no amount or currency.
    promotion: {
      type: 'coupon',
      coupon: { id: 'cyber', valid: true, percent_off: 34, amount_off: null, currency: null, ...coupon },
    },
    ...overrides,
  };
}

function stripeWith(data: unknown[]) {
  const list = vi.fn().mockResolvedValue({ data });
  return { stripe: { promotionCodes: { list } } as unknown as Stripe, list };
}

const resolve = (stripe: Stripe, code = 'CYBER99') =>
  resolvePromotionCode(stripe, code, { price: PRICE, stripeCustomerId: 'cus_1', now: NOW });

describe('normalizePromoCode', () => {
  it('accepts Stripe-shaped codes only', () => {
    expect(normalizePromoCode(' CYBER99 ')).toBe('CYBER99');
    expect(normalizePromoCode('black-friday_2026')).toBe('black-friday_2026');
    expect(normalizePromoCode('CYBER 99')).toBeUndefined();
    expect(normalizePromoCode('')).toBeUndefined();
    expect(normalizePromoCode(42)).toBeUndefined();
  });
});

describe('resolvePromotionCode amount', () => {
  it('gives the amount due after a percent coupon (CYBER99: 150 € → 99 €)', async () => {
    await expect(resolve(stripeWith([promo({}, { percent_off: 34 })]).stripe)).resolves.toEqual({
      id: 'promo_cyber',
      amountDueCents: 9_900,
    });
  });

  it('gives the amount due after a fixed coupon in the price currency, never below 0', async () => {
    const fixed = { percent_off: null, currency: 'eur' };
    await expect(resolve(stripeWith([promo({}, { ...fixed, amount_off: 5_100 })]).stripe)).resolves.toEqual({
      id: 'promo_cyber',
      amountDueCents: 9_900,
    });
    await expect(resolve(stripeWith([promo({}, { ...fixed, amount_off: 20_000 })]).stripe)).resolves.toEqual({
      id: 'promo_cyber',
      amountDueCents: 0,
    });
    await expect(
      resolve(
        stripeWith([
          promo(
            {},
            { percent_off: null, currency: 'usd', amount_off: 1, currency_options: { eur: { amount_off: 5_000 } } },
          ),
        ]).stripe,
      ),
    ).resolves.toEqual({ id: 'promo_cyber', amountDueCents: 10_000 });
  });
});

describe('resolvePromotionCode', () => {
  it('asks Stripe for the active code and returns its id', async () => {
    const { stripe, list } = stripeWith([promo()]);
    await expect(resolve(stripe)).resolves.toMatchObject({ id: 'promo_cyber' });
    // applies_to is includable only, so it must be expanded for the product check to run.
    expect(list).toHaveBeenCalledWith({
      code: 'CYBER99',
      active: true,
      limit: 1,
      expand: ['data.promotion.coupon.applies_to'],
    });
  });

  it('returns null for an unknown or inactive code', async () => {
    await expect(resolve(stripeWith([]).stripe)).resolves.toBeNull();
    await expect(resolve(stripeWith([promo({ active: false })]).stripe)).resolves.toBeNull();
  });

  it('returns null once the code expired or is used up', async () => {
    await expect(resolve(stripeWith([promo({ expires_at: NOW / 1000 - 1 })]).stripe)).resolves.toBeNull();
    await expect(resolve(stripeWith([promo({ max_redemptions: 5, times_redeemed: 5 })]).stripe)).resolves.toBeNull();
  });

  it('returns null when the coupon is invalid or for another product', async () => {
    await expect(resolve(stripeWith([promo({}, { valid: false })]).stripe)).resolves.toBeNull();
    await expect(
      resolve(stripeWith([promo({}, { applies_to: { products: ['prod_other'] } })]).stripe),
    ).resolves.toBeNull();
    await expect(
      resolve(stripeWith([promo({}, { applies_to: { products: ['prod_pro'] } })]).stripe),
    ).resolves.toMatchObject({ id: 'promo_cyber' });
  });

  it('takes a fixed-amount coupon only in the price currency', async () => {
    const fixed = { percent_off: null, amount_off: 5_100 };
    await expect(resolve(stripeWith([promo({}, { ...fixed, currency: 'usd' })]).stripe)).resolves.toBeNull();
    await expect(resolve(stripeWith([promo({}, { ...fixed, currency: 'eur' })]).stripe)).resolves.toMatchObject({
      id: 'promo_cyber',
    });
    await expect(
      resolve(
        stripeWith([promo({}, { ...fixed, currency: 'usd', currency_options: { eur: { amount_off: 5_100 } } })]).stripe,
      ),
    ).resolves.toMatchObject({ id: 'promo_cyber' });
  });

  it('returns null for a code bound to another customer or with a minimum this checkout misses', async () => {
    await expect(resolve(stripeWith([promo({ customer: 'cus_2' })]).stripe)).resolves.toBeNull();
    await expect(
      resolve(
        stripeWith([
          promo({
            restrictions: { first_time_transaction: true, minimum_amount: null, minimum_amount_currency: null },
          }),
        ]).stripe,
      ),
      // Stripe enforces first-purchase-only itself; a refusal falls back to the normal checkout.
    ).resolves.toMatchObject({ id: 'promo_cyber' });
    await expect(
      resolve(
        stripeWith([
          promo({
            restrictions: { first_time_transaction: false, minimum_amount: 20_000, minimum_amount_currency: 'eur' },
          }),
        ]).stripe,
      ),
    ).resolves.toBeNull();
    await expect(resolve(stripeWith([promo({ customer: 'cus_1' })]).stripe)).resolves.toMatchObject({
      id: 'promo_cyber',
    });
  });
});
