/**
 * Every billing plan in one place: what it grants, how long it lasts, what it
 * costs and how it is named. Convex enforces it (convex/lib/billingHelpers.ts,
 * convex/billing.ts), the Stripe routes map prices with it and the UI names
 * plans with it.
 *
 * Keep this module free of `@/` aliases and runtime imports: Convex bundles it
 * and the browser does too. Its only import is the import-free limit tables.
 */
import {
  BASIC_PLAN_PER_FEATURE_LIMITS,
  ELITE_PLAN_PER_FEATURE_LIMITS,
  FREE_PLAN_PER_FEATURE_LIMITS,
  LIVE_PASS_PER_FEATURE_LIMITS,
  PREMIUM_PLAN_PER_FEATURE_LIMITS,
  PRO_MONTHLY_PER_FEATURE_LIMITS,
  type FeatureKey,
} from './plan-limits';

export type ModelTier = 'haiku' | 'sonnet';
export type UsageWindow = 'lifetime' | 'monthly' | 'subscription' | 'unlimited';

/** Display tier of a plan; labels live in `admin.users.badges.plan.<tier>`. */
export type PlanTier = 'free' | 'followup' | 'proMonthly' | 'pro' | 'elite';

/** How a plan is paid: once for a fixed number of days, or every month or year. */
type PlanTerm =
  | { kind: 'none' }
  | { kind: 'oneOff'; days: number }
  | { kind: 'recurring'; interval: 'month' | 'year' }
  /** A timed licence (convex/lib/timedLicenses.ts): its length is the licence's own. */
  | { kind: 'timed' };

export interface PlanDefinition {
  /**
   * Which live plan wins the entitlement when a user holds several (1 first):
   * Elite, then Pro, then Follow-up, then the legacy codes.
   */
  priority?: number;
  /** Access rank: a purchase at or below an active plan's rank buys nothing. 0 for plans never bought. */
  rank: number;
  term: PlanTerm;
  /** What the plan grants while live. Legacy plans grant the nearest plan still sold. */
  modelTier: ModelTier;
  usageWindow: UsageWindow;
  limits: Readonly<Record<FeatureKey, number>>;
  /**
   * Coaching sessions with Laura the plan included when bought before coaching
   * ended (24/11/2026); only the refund rule of those purchases reads them.
   */
  includedSessions?: { count: number; minutes: number };
  /** List price in cents: plans on sale, and withdrawable ones no longer sold (the refund fallback). */
  listPriceCents?: number;
  /** Environment variable that holds the plan's Stripe price id; absent for plans Stripe never sells. */
  stripePriceEnv?: string;
  /** Open to new checkouts. */
  onSale: boolean;
  /** Sold with the 14-day right of withdrawal and a purchase confirmation email (TRLGDCU arts. 98.7, 102-108). */
  withdrawable: boolean;
  /** Retired code whose holders get the entitlements of this plan. */
  legacyOf?: 'pro_3m_150' | 'followup_monthly_1999';
  displayTier: PlanTier | null;
  /** Key under `pages.profile.billing.planNames`; null when the plan has no display name. */
  nameKey: string | null;
}

export const PLAN_CATALOGUE = {
  free: {
    rank: 0,
    term: { kind: 'none' },
    modelTier: 'haiku',
    usageWindow: 'lifetime',
    limits: FREE_PLAN_PER_FEATURE_LIMITS,
    onSale: false,
    withdrawable: false,
    displayTier: 'free',
    nameKey: 'free',
  },
  pro_monthly_4900: {
    priority: 4,
    rank: 2,
    term: { kind: 'recurring', interval: 'month' },
    modelTier: 'sonnet',
    usageWindow: 'monthly',
    limits: PRO_MONTHLY_PER_FEATURE_LIMITS,
    includedSessions: { count: 1, minutes: 30 },
    stripePriceEnv: 'STRIPE_PRICE_PRO_MONTHLY_4900',
    onSale: false,
    withdrawable: false,
    displayTier: 'proMonthly',
    nameKey: 'pro_monthly_4900',
  },
  pro_3m_150: {
    priority: 3,
    rank: 2,
    term: { kind: 'oneOff', days: 90 },
    modelTier: 'sonnet',
    usageWindow: 'subscription',
    limits: PREMIUM_PLAN_PER_FEATURE_LIMITS,
    includedSessions: { count: 1, minutes: 60 },
    listPriceCents: 15_000,
    stripePriceEnv: 'STRIPE_PRICE_PRO_3M_150',
    onSale: true,
    withdrawable: true,
    displayTier: 'pro',
    nameKey: 'pro_3m_150',
  },
  elite_3m_500: {
    priority: 1,
    rank: 3,
    term: { kind: 'oneOff', days: 90 },
    modelTier: 'sonnet',
    usageWindow: 'subscription',
    limits: ELITE_PLAN_PER_FEATURE_LIMITS,
    includedSessions: { count: 3, minutes: 60 },
    listPriceCents: 50_000,
    stripePriceEnv: 'STRIPE_PRICE_ELITE_3M_500',
    // Off sale since coaching ended (24/11/2026); old purchases keep the right of withdrawal.
    onSale: false,
    withdrawable: true,
    displayTier: 'elite',
    nameKey: 'elite_3m_500',
  },
  elite_6m_1500: {
    priority: 2,
    rank: 3,
    term: { kind: 'oneOff', days: 180 },
    modelTier: 'sonnet',
    usageWindow: 'subscription',
    limits: ELITE_PLAN_PER_FEATURE_LIMITS,
    includedSessions: { count: 3, minutes: 60 },
    stripePriceEnv: 'STRIPE_PRICE_ELITE_6M_1500',
    onSale: false,
    withdrawable: false,
    displayTier: 'elite',
    nameKey: 'elite_6m_1500',
  },
  followup_monthly_1999: {
    priority: 5,
    rank: 1,
    term: { kind: 'recurring', interval: 'month' },
    modelTier: 'haiku',
    usageWindow: 'monthly',
    limits: BASIC_PLAN_PER_FEATURE_LIMITS,
    listPriceCents: 1_999,
    stripePriceEnv: 'STRIPE_PRICE_FOLLOWUP_MONTHLY_1999',
    onSale: true,
    withdrawable: true,
    displayTier: 'followup',
    nameKey: 'followup_monthly_1999',
  },
  live_pass: {
    rank: 0,
    term: { kind: 'timed' },
    modelTier: 'sonnet',
    usageWindow: 'subscription',
    limits: LIVE_PASS_PER_FEATURE_LIMITS,
    onSale: false,
    withdrawable: false,
    displayTier: null,
    nameKey: 'live_pass',
  },
  basic_monthly_19: {
    priority: 8,
    rank: 1,
    term: { kind: 'recurring', interval: 'month' },
    modelTier: 'haiku',
    usageWindow: 'monthly',
    limits: BASIC_PLAN_PER_FEATURE_LIMITS,
    onSale: false,
    withdrawable: false,
    legacyOf: 'followup_monthly_1999',
    displayTier: 'followup',
    nameKey: null,
  },
  basic_yearly_180: {
    priority: 7,
    rank: 1,
    term: { kind: 'recurring', interval: 'year' },
    modelTier: 'haiku',
    usageWindow: 'monthly',
    limits: BASIC_PLAN_PER_FEATURE_LIMITS,
    onSale: false,
    withdrawable: false,
    legacyOf: 'followup_monthly_1999',
    displayTier: 'followup',
    nameKey: null,
  },
  premium_3m_oneoff: {
    priority: 6,
    rank: 2,
    term: { kind: 'oneOff', days: 90 },
    modelTier: 'sonnet',
    usageWindow: 'subscription',
    limits: PREMIUM_PLAN_PER_FEATURE_LIMITS,
    includedSessions: { count: 1, minutes: 30 },
    onSale: false,
    withdrawable: false,
    legacyOf: 'pro_3m_150',
    displayTier: 'pro',
    nameKey: null,
  },
} as const satisfies Record<string, PlanDefinition>;

export type BillingPlanCode = keyof typeof PLAN_CATALOGUE;

/** Plan codes a billingSubscriptions row can hold: 'free' is the absence of one, 'live_pass' a timed licence. */
export type PaidPlanCode = Exclude<BillingPlanCode, 'free' | 'live_pass'>;

/** Paid plans in the order the subscription validator lists them (current first, then legacy). */
export const PAID_PLAN_CODES = [
  'pro_monthly_4900',
  'pro_3m_150',
  'elite_3m_500',
  'elite_6m_1500',
  'followup_monthly_1999',
  'basic_monthly_19',
  'basic_yearly_180',
  'premium_3m_oneoff',
] as const satisfies readonly PaidPlanCode[];

/** A paid code added to the catalogue but not to `PAID_PLAN_CODES` fails here, so the derived lists can't miss it. */
type UnlistedPaidPlanCode = Exclude<PaidPlanCode, (typeof PAID_PLAN_CODES)[number]>;
const EVERY_PAID_PLAN_IS_LISTED: [UnlistedPaidPlanCode] extends [never] ? true : UnlistedPaidPlanCode = true;
void EVERY_PAID_PLAN_IS_LISTED;

type CodesWhere<Key extends keyof PlanDefinition, Value> = {
  [Code in PaidPlanCode]: Key extends keyof (typeof PLAN_CATALOGUE)[Code]
    ? (typeof PLAN_CATALOGUE)[Code][Key] extends Value
      ? Code
      : never
    : never;
}[PaidPlanCode];

/** Plans open to new checkouts. */
export type OnSalePlanCode = CodesWhere<'onSale', true>;
/** Plans with a Stripe price, so a Stripe event can grant them. */
export type StripePlanCode = CodesWhere<'stripePriceEnv', string>;
/** Plans sold with the right of withdrawal and a purchase confirmation. */
export type WithdrawablePlanCode = CodesWhere<'withdrawable', true>;
export type OneOffPlanCode = CodesWhere<'term', { kind: 'oneOff' }>;

function definition(code: PaidPlanCode): PlanDefinition {
  return PLAN_CATALOGUE[code];
}

export const ON_SALE_PLAN_CODES = PAID_PLAN_CODES.filter((code): code is OnSalePlanCode => definition(code).onSale);
export const STRIPE_PLAN_CODES = PAID_PLAN_CODES.filter(
  (code): code is StripePlanCode => definition(code).stripePriceEnv !== undefined,
);
export const WITHDRAWABLE_PLAN_CODES = PAID_PLAN_CODES.filter(
  (code): code is WithdrawablePlanCode => definition(code).withdrawable,
);

function isBillingPlanCode(code: string): code is BillingPlanCode {
  // Convex typechecks against ES2021, which has no Object.hasOwn.
  return Object.prototype.hasOwnProperty.call(PLAN_CATALOGUE, code);
}

export function isPaidPlanCode(code: string): code is PaidPlanCode {
  return (PAID_PLAN_CODES as readonly string[]).includes(code);
}

/** The catalogue entry of a code, or undefined for a code this app does not know. */
export function planOf(code: string): PlanDefinition | undefined {
  return isBillingPlanCode(code) ? PLAN_CATALOGUE[code] : undefined;
}

export function isOneOffPlanCode(code: string): code is OneOffPlanCode {
  return planOf(code)?.term.kind === 'oneOff';
}

export const DAY_MS = 24 * 60 * 60 * 1000;

/** Length of a one-off plan in ms; undefined for every other plan. */
export function oneOffDurationMs(code: string): number | undefined {
  const term = planOf(code)?.term;
  return term?.kind === 'oneOff' ? term.days * DAY_MS : undefined;
}

/**
 * When a one-off plan bought at `paidAt` ends, counted from the payment so a
 * late or retried processing never adds days; undefined for other plans.
 */
export function oneOffPeriodEnd(code: string, paidAt: number): number | undefined {
  const duration = oneOffDurationMs(code);
  return duration === undefined ? undefined : paidAt + duration;
}

/**
 * Recurring period assumed when a row has no stored period end. Generous (31 or
 * 366 days) because it only bounds a missed cancellation, never a renewal.
 */
export function recurringIntervalMs(code: string): number {
  const term = planOf(code)?.term;
  return term?.kind === 'recurring' && term.interval === 'year' ? 366 * DAY_MS : 31 * DAY_MS;
}

/** Access rank of a code (0 when unknown). */
export function planRank(code: string): number {
  return planOf(code)?.rank ?? 0;
}

/** Paid plans, the one that wins the entitlement first (see `PlanDefinition.priority`). */
export const PLAN_PRIORITY: readonly PaidPlanCode[] = [...PAID_PLAN_CODES].sort(
  (a, b) => (definition(a).priority ?? Infinity) - (definition(b).priority ?? Infinity),
);

/** Display tier of a code for the admin badges; null for a code with no label. */
export function planTier(code: string): PlanTier | null {
  return planOf(code)?.displayTier ?? null;
}

/** Keys under `pages.profile.billing.planNames`. */
export type PlanNameKey = NonNullable<(typeof PLAN_CATALOGUE)[BillingPlanCode]['nameKey']>;

/** `pages.profile.billing.planNames` key of a code, or null. */
export function planNameKey(code: string): string | null {
  return planOf(code)?.nameKey ?? null;
}

/** The Stripe price id of a plan from the environment; undefined when not configured. */
export function stripePriceIdOf(code: StripePlanCode, env: Record<string, string | undefined>): string | undefined {
  const name = definition(code).stripePriceEnv;
  return name ? env[name] : undefined;
}

/** The plan a Stripe price id sells, or undefined when it is none of this app's prices. */
export function planCodeForPriceId(
  priceId: string | null | undefined,
  env: Record<string, string | undefined>,
): StripePlanCode | undefined {
  if (!priceId) return undefined;
  return STRIPE_PLAN_CODES.find((code) => stripePriceIdOf(code, env) === priceId);
}
