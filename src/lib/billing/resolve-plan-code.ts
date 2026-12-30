import { STRIPE_PLAN_CODES, oneOffPeriodEnd, planCodeForPriceId, type StripePlanCode } from '../constants/plans';

/** A plan a Stripe event can grant: one with a Stripe price (src/lib/constants/plans.ts). */
export type WebhookPlanCode = StripePlanCode;

/** A Stripe metadata plan code, or undefined when it is not one this app grants. */
export function parsePlanCode(value: string | null | undefined): WebhookPlanCode | undefined {
  return STRIPE_PLAN_CODES.find((code) => code === value);
}

export function resolvePlanCodeFromPriceId(priceId?: string | null): WebhookPlanCode | undefined {
  return planCodeForPriceId(priceId, process.env);
}

/**
 * For one-off plans, the period end counted from when the payment was made, so
 * a late or retried processing never adds days. Undefined for recurring plans.
 */
export function computeOneOffPeriodEnd(planCode: WebhookPlanCode, paidAt: number): number | undefined {
  return oneOffPeriodEnd(planCode, paidAt);
}
