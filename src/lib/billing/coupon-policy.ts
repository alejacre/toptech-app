import type Stripe from 'stripe';

/**
 * Coupon policy.
 * Every coupon and promotion code the app creates goes through these
 * builders, so no code can be unlimited, open-ended or valid for any product.
 */

/** Marks a coupon as created under this policy; promotion codes require it. */
const COUPON_POLICY_VERSION = 'coupon-policy-v1';

/** Default validity window for coupons and promotion codes. */
const COUPON_DEFAULT_TTL_DAYS = 30;

const DAY_SECONDS = 24 * 60 * 60;

/** Plans a coupon can target: the ones sold through our checkout. */
export const COUPON_PLAN_CODES = ['pro_3m_150', 'followup_monthly_1999'] as const;
type CouponPlanCode = (typeof COUPON_PLAN_CODES)[number];

export interface CouponInput {
  percent_off?: number;
  amount_off?: number;
  currency?: string;
  duration?: 'once' | 'repeating' | 'forever';
  duration_in_months?: number;
  name?: string;
  id?: string;
  max_redemptions?: number;
  redeem_by?: number;
  plan_codes: readonly CouponPlanCode[];
}

/** Product and list price of each targeted plan, read from Stripe. */
export interface CouponTargetPrice {
  planCode: CouponPlanCode;
  product: string;
  unitAmount: number | null;
  currency: string;
}

function nowSeconds(): number {
  return Math.floor(Date.now() / 1000);
}

function defaultExpiry(now: number): number {
  return now + COUPON_DEFAULT_TTL_DAYS * DAY_SECONDS;
}

/**
 * A discount is full when it is 100% off, or a fixed amount that covers the
 * cheapest targeted plan in that currency.
 */
function isFullDiscount(input: CouponInput, targets: readonly CouponTargetPrice[]): boolean {
  if (input.percent_off != null) return input.percent_off >= 100;
  const amountOff = input.amount_off ?? 0;
  const currency = input.currency?.toLowerCase();
  return targets.some(
    (target) =>
      target.currency.toLowerCase() === currency && target.unitAmount != null && amountOff >= target.unitAmount,
  );
}

export function buildCouponParams(
  input: CouponInput,
  targets: readonly CouponTargetPrice[],
): Stripe.CouponCreateParams {
  if ((input.percent_off == null) === (input.amount_off == null)) {
    throw new Error('Provide exactly one of percent_off or amount_off.');
  }
  if (input.amount_off != null && !input.currency) {
    throw new Error('currency is required when amount_off is set.');
  }
  if (input.duration === 'repeating' && !input.duration_in_months) {
    throw new Error('duration_in_months is required when duration is "repeating".');
  }
  if (input.plan_codes.length === 0 || targets.length === 0) {
    throw new Error('plan_codes is required: a coupon must be restricted to the plans it is for.');
  }

  const now = nowSeconds();
  const full = isFullDiscount(input, targets);
  if (full && input.duration && input.duration !== 'once') {
    throw new Error('A full-discount coupon can only apply once (duration "once").');
  }
  if (!full && input.max_redemptions == null) {
    throw new Error('max_redemptions is required for a partial discount; codes are never unlimited.');
  }
  const redeemBy = input.redeem_by ?? defaultExpiry(now);
  if (redeemBy <= now) {
    throw new Error('redeem_by must be in the future.');
  }

  const params: Stripe.CouponCreateParams = {
    duration: input.duration ?? 'once',
    max_redemptions: input.max_redemptions ?? 1,
    redeem_by: redeemBy,
    applies_to: { products: [...new Set(targets.map((target) => target.product))] },
    metadata: {
      policy: COUPON_POLICY_VERSION,
      full_discount: String(full),
      plan_codes: input.plan_codes.join(','),
    },
  };
  if (input.percent_off != null) params.percent_off = input.percent_off;
  if (input.amount_off != null) params.amount_off = input.amount_off;
  if (input.currency) params.currency = input.currency;
  if (input.duration_in_months) params.duration_in_months = input.duration_in_months;
  if (input.name) params.name = input.name;
  if (input.id) params.id = input.id;
  return params;
}

export interface PromotionCodeInput {
  coupon: string;
  code?: string;
  active?: boolean;
  max_redemptions?: number;
  expires_at?: number;
  first_time_transaction?: boolean;
  customer?: string;
  minimum_amount?: number;
  minimum_amount_currency?: string;
}

type PolicyCoupon = Pick<Stripe.Coupon, 'id' | 'redeem_by' | 'metadata'>;

export function buildPromotionCodeParams(
  input: PromotionCodeInput,
  coupon: PolicyCoupon,
): Stripe.PromotionCodeCreateParams {
  if (coupon.metadata?.policy !== COUPON_POLICY_VERSION) {
    throw new Error(
      `Coupon ${coupon.id} was not created under the coupon policy (no expiry, cap or product restriction guaranteed). Create a new coupon with stripe_create_coupon.`,
    );
  }
  const full = coupon.metadata.full_discount === 'true';
  if (!full && input.max_redemptions == null) {
    throw new Error('max_redemptions is required for a partial discount; codes are never unlimited.');
  }

  const now = nowSeconds();
  const couponEnd = coupon.redeem_by ?? Number.POSITIVE_INFINITY;
  const expiresAt = Math.min(input.expires_at ?? defaultExpiry(now), couponEnd);
  if (expiresAt <= now) {
    throw new Error('expires_at must be in the future and the coupon must still be redeemable.');
  }

  // Stripe has no per-customer limit for a shared code; first-time-only plus
  // our own checkout and webhook checks enforce one voucher per customer.
  const restrictions: Stripe.PromotionCodeCreateParams.Restrictions = {
    first_time_transaction: input.first_time_transaction ?? true,
  };
  if (input.minimum_amount !== undefined) restrictions.minimum_amount = input.minimum_amount;
  if (input.minimum_amount_currency !== undefined) {
    restrictions.minimum_amount_currency = input.minimum_amount_currency;
  }

  // 2026-08-26.dahlia nests the coupon under `promotion`.
  const params: Stripe.PromotionCodeCreateParams = {
    promotion: { type: 'coupon', coupon: coupon.id },
    max_redemptions: input.max_redemptions ?? 1,
    expires_at: expiresAt,
    restrictions,
  };
  if (input.code !== undefined) params.code = input.code;
  if (input.active !== undefined) params.active = input.active;
  if (input.customer !== undefined) params.customer = input.customer;
  return params;
}
