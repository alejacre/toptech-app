import { v, type Infer } from 'convex/values';
import { PAID_PLAN_CODES, WITHDRAWABLE_PLAN_CODES } from '../../src/lib/constants/plans';
import { LOCALES, resolveLocale } from '../../src/i18n/locales';
import { TOOLS_CONTRACT_VERSION } from './coachingSessions';

/**
 * Shared Convex validators: the CV Roast analysis shape (lib/aiOutputValidators.ts), billing codes/statuses and
 * salary context (schema.ts and their functions), and error-log browser info (errorLogs.submit).
 */

export const atsScoreValidator = v.object({
  score: v.number(),
  keywordsFound: v.array(v.string()),
  keywordsMissing: v.array(v.string()),
  formatIssues: v.array(v.string()),
});

export const cvSectionValidator = v.object({
  name: v.string(),
  score: v.number(),
  current: v.optional(v.string()),
  verdict: v.string(),
  rewrite: v.optional(v.string()),
});

// For new data (mutations) - no deprecated fields
export const quickWinInputValidator = v.object({
  title: v.optional(v.string()),
  action: v.string(),
  before: v.optional(v.string()),
  after: v.string(),
  impact: v.string(),
});

export const methodologyScoresValidator = v.object({
  atsCompatibility: v.number(),
  firstImpression: v.number(),
  contentAchievements: v.number(),
  professionalism: v.number(),
});

// For mutations - uses input validators (no deprecated fields)
export const cvAnalysisInputValidator = v.object({
  atsScore: atsScoreValidator,
  overallScore: v.number(),
  percentile: v.string(),
  sixSecondVerdict: v.string(),
  sections: v.array(cvSectionValidator),
  hardTruths: v.array(v.string()),
  quickWins: v.array(quickWinInputValidator),
  recruiterPerspective: v.string(),
  methodologyScores: v.optional(methodologyScoresValidator),
});

/** Billing plan codes storable on a billingSubscriptions row (src/lib/constants/plans.ts). */
export const paidPlanCodeValidator = v.union(...PAID_PLAN_CODES.map((planCode) => v.literal(planCode)));

/** Billing subscription statuses (mirrors BillingStatus in billingHelpers.ts, minus 'none'). */
export const billingStatusValidator = v.union(
  v.literal('active'),
  v.literal('trialing'),
  v.literal('past_due'),
  v.literal('unpaid'),
  v.literal('incomplete'),
  v.literal('canceled'),
  v.literal('expired'),
);

/**
 * Chargeback policy the webhook route picks from the dispute's status
 * (`disputeActionFor`): pause access, restore it (won) or make the revoke final (lost).
 */
export const disputeActionValidator = v.union(v.literal('pause'), v.literal('restore'), v.literal('finalize'));
export type DisputeAction = Infer<typeof disputeActionValidator>;

/**
 * Browser info validator for error logs.
 */
export const browserInfoValidator = v.object({
  userAgent: v.string(),
  platform: v.string(),
  language: v.string(),
  viewportWidth: v.number(),
  viewportHeight: v.number(),
  deviceMemory: v.optional(v.number()),
  hardwareConcurrency: v.optional(v.number()),
  connectionType: v.optional(v.string()),
});

export const salaryCountryCodeValidator = v.union(
  v.literal('ES'),
  v.literal('US'),
  v.literal('GB'),
  v.literal('FR'),
  v.literal('IT'),
  v.literal('DE'),
  v.literal('IE'),
  v.literal('CH'),
  v.literal('CA'),
  v.literal('MX'),
  v.literal('BR'),
);

export const salaryCurrencyCodeValidator = v.union(
  v.literal('EUR'),
  v.literal('USD'),
  v.literal('GBP'),
  v.literal('CHF'),
  v.literal('CAD'),
  v.literal('MXN'),
  v.literal('BRL'),
);

export const salaryPayPeriodValidator = v.union(v.literal('annual'), v.literal('monthly'), v.literal('hourly'));

/** Every locale the app ships (`src/i18n/locales.ts`). */
const localeValidator = v.union(...LOCALES.map((locale) => v.literal(locale)));

export const salaryLocaleValidator = localeValidator;

export const salaryJobContextValidator = v.object({
  role: v.string(),
  companyOrSector: v.string(),
  location: v.string(),
  yearsExperience: v.string(),
  level: v.string(),
  workMode: v.string(),
  countryCode: salaryCountryCodeValidator,
  currencyCode: salaryCurrencyCodeValidator,
  payPeriod: salaryPayPeriodValidator,
  currentSalary: v.optional(v.number()),
  locale: salaryLocaleValidator,
});

export const storedSalaryFormDataValidator = v.object({
  role: v.string(),
  companyOrSector: v.string(),
  location: v.string(),
  yearsExperience: v.string(),
  level: v.optional(v.string()),
  workMode: v.optional(v.string()),
  // Optional so analyses created before structured market support remain valid.
  countryCode: v.optional(salaryCountryCodeValidator),
  currencyCode: v.optional(salaryCurrencyCodeValidator),
  payPeriod: v.optional(salaryPayPeriodValidator),
  currentSalary: v.optional(v.number()),
  locale: v.optional(salaryLocaleValidator),
});

/**
 * Plans whose paid checkout gets a purchase confirmation email
 * (`purchaseConfirmations`): the plans sold with the right of withdrawal.
 */
export const PURCHASE_CONFIRMATION_PLAN_CODES = WITHDRAWABLE_PLAN_CODES;
export const PURCHASE_CONFIRMATION_LOCALES = LOCALES;

export const purchaseConfirmationPlanCodeValidator = v.union(
  ...PURCHASE_CONFIRMATION_PLAN_CODES.map((planCode) => v.literal(planCode)),
);
export const purchaseConfirmationLocaleValidator = localeValidator;
export type PurchaseConfirmationPlanCode = Infer<typeof purchaseConfirmationPlanCodeValidator>;
export type PurchaseConfirmationLocale = Infer<typeof purchaseConfirmationLocaleValidator>;

export function isPurchaseConfirmationPlan(planCode: string): planCode is PurchaseConfirmationPlanCode {
  return (PURCHASE_CONFIRMATION_PLAN_CODES as readonly string[]).includes(planCode);
}

/** The locale when the app ships it, else Spanish. */
export function toPurchaseConfirmationLocale(value: string | undefined | null): PurchaseConfirmationLocale {
  return resolveLocale(value);
}

/**
 * Built by the billing routes from the paid checkout session
 * (`getPurchaseConfirmation`). No buyer identity: the email goes to the
 * account's address, read when it is sent.
 */
export const purchaseConfirmationArgValidator = v.object({
  locale: v.optional(purchaseConfirmationLocaleValidator),
  /** `TOOLS_CONTRACT_VERSION` for purchases through the tools-only checkout; absent for the old contract. */
  contractVersion: v.optional(v.literal(TOOLS_CONTRACT_VERSION)),
  amountTotal: v.optional(v.number()),
  currency: v.optional(v.string()),
  immediateStartRequested: v.boolean(),
  paidAt: v.number(),
});
export type PurchaseConfirmationArg = Infer<typeof purchaseConfirmationArgValidator>;
