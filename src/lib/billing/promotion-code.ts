import type Stripe from 'stripe';

/**
 * Stripe customer-facing codes: letters, digits and dashes (underscores kept
 * for older codes). Anything else from a link is ignored, never sent to Stripe.
 */
const PROMO_CODE_PATTERN = /^[A-Za-z0-9_-]{1,40}$/;

/** The code from a campaign link (`?promo=CYBER99`), or undefined when it is not a code. */
export function normalizePromoCode(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  return PROMO_CODE_PATTERN.test(trimmed) ? trimmed : undefined;
}

/** A promotion code to pre-apply, with what the buyer pays once it is applied (minor units). */
export interface ResolvedPromotionCode {
  id: string;
  /** Undefined when the price has no unit amount (the text then names no figure). */
  amountDueCents?: number;
}

/** The price's amount after the coupon: a percent off, or a fixed amount in the price currency, never below 0. */
function amountAfterCoupon(price: Stripe.Price, coupon: Stripe.Coupon): number | undefined {
  if (price.unit_amount === null) return undefined;
  if (coupon.percent_off !== null) return Math.round(price.unit_amount * (1 - coupon.percent_off / 100));
  const off =
    coupon.currency === price.currency ? coupon.amount_off : coupon.currency_options?.[price.currency]?.amount_off;
  return off == null ? undefined : Math.max(0, price.unit_amount - off);
}

/**
 * The active promotion code Stripe would accept on this checkout, or null.
 * The code comes from the client, so the server checks it against Stripe:
 * active and not expired or used up, its coupon still valid, in this price's
 * currency when it is a fixed amount, and (when restricted) for this product,
 * open to this customer, no minimum amount this checkout misses. A
 * first-purchase-only code is passed on: Stripe enforces it and the route
 * falls back to the normal checkout when Stripe refuses. Null keeps the
 * normal checkout (with the promotion-code field).
 */
export async function resolvePromotionCode(
  stripe: Stripe,
  code: string,
  { price, stripeCustomerId, now = Date.now() }: { price: Stripe.Price; stripeCustomerId: string; now?: number },
): Promise<ResolvedPromotionCode | null> {
  const { data } = await stripe.promotionCodes.list({
    code,
    active: true,
    limit: 1,
    // applies_to is includable only: without it the product check below would never run.
    expand: ['data.promotion.coupon.applies_to'],
  });
  const promo = data[0];
  if (!promo?.active) return null;
  if (promo.expires_at !== null && promo.expires_at * 1000 <= now) return null;
  if (promo.max_redemptions !== null && promo.times_redeemed >= promo.max_redemptions) return null;
  const customer = typeof promo.customer === 'string' ? promo.customer : promo.customer?.id;
  if (customer && customer !== stripeCustomerId) return null;

  const coupon = promo.promotion.coupon;
  if (!coupon || typeof coupon === 'string' || !coupon.valid) return null;
  const product = typeof price.product === 'string' ? price.product : price.product.id;
  if (coupon.applies_to?.products && !coupon.applies_to.products.includes(product)) return null;
  // A fixed amount in another currency would not apply to this price.
  if (coupon.amount_off !== null && coupon.currency !== price.currency && !coupon.currency_options?.[price.currency]) {
    return null;
  }

  const { minimum_amount: minimum, minimum_amount_currency: minimumCurrency } = promo.restrictions;
  if (minimum !== null && (minimumCurrency !== price.currency || (price.unit_amount ?? 0) < minimum)) return null;
  return { id: promo.id, amountDueCents: amountAfterCoupon(price, coupon) };
}
