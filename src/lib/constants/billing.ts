import {
  FREE_PLAN_PER_FEATURE_LIMITS,
  BASIC_PLAN_PER_FEATURE_LIMITS,
  PRO_MONTHLY_PER_FEATURE_LIMITS,
  PREMIUM_PLAN_PER_FEATURE_LIMITS,
  ELITE_PLAN_PER_FEATURE_LIMITS,
  type FeatureKey,
} from './plan-limits';

export const BILLING_PRICES = {
  proOneOffEur: 150,
  followupMonthlyEur: 19.99,
} as const;

export type StripePlanCode =
  'pro_monthly_4900' | 'pro_3m_150' | 'followup_monthly_1999' | 'elite_3m_500' | 'elite_6m_1500';

export function getStripePriceId(planCode: StripePlanCode): string {
  const map: Record<StripePlanCode, string | undefined> = {
    pro_monthly_4900: process.env.STRIPE_PRICE_PRO_MONTHLY_4900,
    pro_3m_150: process.env.STRIPE_PRICE_PRO_3M_150,
    followup_monthly_1999: process.env.STRIPE_PRICE_FOLLOWUP_MONTHLY_1999,
    elite_3m_500: process.env.STRIPE_PRICE_ELITE_3M_500,
    elite_6m_1500: process.env.STRIPE_PRICE_ELITE_6M_1500,
  };

  const priceId = map[planCode];
  if (!priceId) {
    throw new Error(`Missing Stripe price ID for plan ${planCode}`);
  }

  return priceId;
}

/** The tools the pricing cards and the profile list, in display order. */
export const DISPLAY_FEATURE_KEYS = [
  'cvRoast',
  'salary',
  'linkedin',
  'mockInterview',
  'coverLetter',
  'resumeBuilder',
] as const;
export type DisplayFeatureKey = (typeof DISPLAY_FEATURE_KEYS)[number];

/** The voice interview is metered in minutes; every other tool in uses. */
export const MINUTE_METERED_FEATURES: ReadonlySet<string> = new Set(['mockInterview']);

// Walks the key list rather than each table, so the display order never
// depends on how a plan table is written.
function pickDisplayLimits(limits: Record<FeatureKey, number>): Record<DisplayFeatureKey, number> {
  return Object.fromEntries(DISPLAY_FEATURE_KEYS.map((key) => [key, limits[key]])) as Record<DisplayFeatureKey, number>;
}

/**
 * Per-feature limits shown to users, picked from the plan tables the server
 * enforces (./plan-limits.ts). `mockInterview` is MINUTES of voice
 * interview, every other key is uses.
 */
export const PLAN_LIMITS_DISPLAY = {
  free: pickDisplayLimits(FREE_PLAN_PER_FEATURE_LIMITS),
  followup: pickDisplayLimits(BASIC_PLAN_PER_FEATURE_LIMITS),
  proMonthly: pickDisplayLimits(PRO_MONTHLY_PER_FEATURE_LIMITS),
  pro: pickDisplayLimits(PREMIUM_PLAN_PER_FEATURE_LIMITS),
  elite: pickDisplayLimits(ELITE_PLAN_PER_FEATURE_LIMITS),
};

/** ICU values for copy that quotes the Free allowances (landing list, pricing FAQ). */
export const FREE_PLAN_COPY_VALUES = {
  uses: FREE_PLAN_PER_FEATURE_LIMITS.cvRoast,
  assists: FREE_PLAN_PER_FEATURE_LIMITS.resumeBuilder,
  voiceMinutes: FREE_PLAN_PER_FEATURE_LIMITS.mockInterview,
} as const;
