import type { GenericDatabaseReader, GenericDatabaseWriter } from 'convex/server';
import type { DataModel, Doc, Id } from '../_generated/dataModel';
import {
  ELITE_PLAN_PER_FEATURE_LIMITS,
  FEATURE_LIMIT_FIELDS,
  RESUME_EXTRACTS_PER_DAY,
  type FeatureKey,
  type FeatureLimitField,
} from '../../src/lib/constants/plan-limits';
import {
  DAY_MS,
  PLAN_CATALOGUE,
  PLAN_PRIORITY,
  isOneOffPlanCode,
  oneOffDurationMs,
  planOf,
  recurringIntervalMs,
  type BillingPlanCode,
  type ModelTier,
  type PaidPlanCode,
  type UsageWindow,
} from '../../src/lib/constants/plans';
import { isEmailWhitelisted } from './emailWhitelist';
import { heldLicenseWindows, isInsideWindows, passChainAt, type PassWindow } from './timedLicenses';

export { FEATURE_LIMIT_FIELDS, RESUME_EXTRACTS_PER_DAY };
export type { FeatureLimitField };
export type { BillingPlanCode, ModelTier, PaidPlanCode };

export type BillingStatus =
  'none' | 'active' | 'trialing' | 'past_due' | 'unpaid' | 'incomplete' | 'canceled' | 'expired';

export const FEATURE_KEYS: readonly FeatureKey[] = [
  'cvRoast',
  'salary',
  'linkedin',
  'mockInterview',
  'coverLetter',
  'resumeBuilder',
  'jobFit',
  'selfMapping',
];

export type FeatureTable =
  | 'cvRoasts'
  | 'salaryAnalyses'
  | 'linkedinReviews'
  | 'mockInterviews'
  | 'coverLetters'
  | 'generatedResumes'
  | 'resumeAssists'
  | 'jobFitResults'
  | 'selfMaps';

export const BILLING_DEFAULT_FEATURE_LIMIT = 12;
export const TESTER_DURATION_MS = 30 * DAY_MS;

/** The persisted expiry of a one-off plan: the period end Stripe gave, else its length from `now`. */
export function resolveSubscriptionExpiresAt(
  planCode: PaidPlanCode,
  now: number,
  currentPeriodEnd?: number,
): number | undefined {
  const duration = oneOffDurationMs(planCode);
  if (duration === undefined) return undefined;
  return currentPeriodEnd ?? now + duration;
}

export interface EntitlementOverrides {
  isAdmin?: boolean;
  isTester?: boolean;
  testerActivatedAt?: number;
}

/**
 * Internal ceiling for accounts the product treats as unlimited: admins, active
 * testers, whitelisted emails and a non-finite admin override.
 * The user still sees "unlimited"; a leaked or misused account stops at three
 * times the Elite plan per feature within a rolling 30 days. Elite grants its
 * limits for a 90- or 180-day plan, so this is well past any real use.
 */
const UNLIMITED_ACCOUNT_CEILING_MULTIPLIER = 3;
export const UNLIMITED_ACCOUNT_WINDOW_MS = 30 * 24 * 60 * 60 * 1000;

/** The ceiling for one feature (uses; minutes for `mockInterview`). */
export function unlimitedAccountCeiling(feature: FeatureKey): number {
  return ELITE_PLAN_PER_FEATURE_LIMITS[feature] * UNLIMITED_ACCOUNT_CEILING_MULTIPLIER;
}

export const featureTableMap: Record<FeatureKey, FeatureTable> = {
  cvRoast: 'cvRoasts',
  salary: 'salaryAnalyses',
  linkedin: 'linkedinReviews',
  mockInterview: 'mockInterviews',
  coverLetter: 'coverLetters',
  // The resume builder bills per AI assist, not per document: creating, editing,
  // duplicating and exporting a document are free.
  resumeBuilder: 'resumeAssists',
  jobFit: 'jobFitResults',
  // One map is one use; recomputing it after a discard patches the row and is free.
  selfMapping: 'selfMaps',
};

/**
 * Every per-feature limit zeroed  -  applied to a blocked user so remainingByFeature
 * is 0 everywhere. Derived from featureTableMap keys so a newly-added feature is
 * blocked automatically (a hand-written literal would silently keep it accessible).
 */
export const BLOCKED_PER_FEATURE_LIMITS: Record<FeatureKey, number> = Object.fromEntries(
  (Object.keys(featureTableMap) as FeatureKey[]).map((k) => [k, 0]),
) as Record<FeatureKey, number>;

/** `anchor` moved by `months` whole months (UTC), its day clamped to the month's last day, as Stripe bills. */
function addBillingMonths(anchor: Date, months: number): number {
  const year = anchor.getUTCFullYear();
  const month = anchor.getUTCMonth() + months;
  const lastDay = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
  return Date.UTC(
    year,
    month,
    Math.min(anchor.getUTCDate(), lastDay),
    anchor.getUTCHours(),
    anchor.getUTCMinutes(),
    anchor.getUTCSeconds(),
    anchor.getUTCMilliseconds(),
  );
}

/**
 * Start of the billing month `now` falls in: the subscription's own day of the
 * month, stepped from `anchor` (its period start) by whole months. A yearly
 * plan with a monthly allowance, a period a late renewal webhook has not moved
 * yet, or an admin-provisioned row without a period all reset monthly.
 */
export function billingMonthStart(anchor: number, now: number): number {
  if (now <= anchor) return anchor;
  const start = new Date(anchor);
  const current = new Date(now);
  const months =
    (current.getUTCFullYear() - start.getUTCFullYear()) * 12 + (current.getUTCMonth() - start.getUTCMonth());
  const candidate = addBillingMonths(start, months);
  return candidate <= now ? candidate : addBillingMonths(start, months - 1);
}

/**
 * Where a recurring plan's monthly allowance starts at `now`. A monthly plan
 * inside the period Stripe last sent uses that period as is: Stripe clamps a
 * 31st to the 28th in February and goes back to the 31st in March, which a
 * month step from the 28th would cut short. Otherwise (a yearly plan with a
 * monthly allowance, a renewal webhook still on its way, a row an admin
 * provisioned without a period) the month steps from the period start.
 */
function billingWindowStart(
  subscription: Doc<'billingSubscriptions'>,
  term: { kind: string; interval?: 'month' | 'year' },
  now: number,
): number {
  const { currentPeriodStart, currentPeriodEnd, createdAt } = subscription;
  const billedMonthly = term.kind === 'recurring' && term.interval === 'month';
  if (
    billedMonthly &&
    currentPeriodStart !== undefined &&
    currentPeriodEnd !== undefined &&
    currentPeriodStart <= now &&
    now < currentPeriodEnd
  ) {
    return currentPeriodStart;
  }
  // Past the period end with no renewal event yet: the next period began at that end.
  const pastPeriodEnd = billedMonthly && currentPeriodEnd !== undefined && now >= currentPeriodEnd;
  return billingMonthStart(pastPeriodEnd ? currentPeriodEnd : (currentPeriodStart ?? createdAt), now);
}

function startOfCurrentMonthTimestamp(now: number): number {
  const date = new Date(now);
  return new Date(date.getFullYear(), date.getMonth(), 1).getTime();
}

/** A status that grants the plan: only active and trialing (past_due, unpaid and the rest never do). */
export function isLiveStatus(status: BillingStatus): boolean {
  return status === 'active' || status === 'trialing';
}

export interface EntitlementResult {
  planCode: BillingPlanCode;
  status: BillingStatus;
  modelTier: ModelTier;
  canUsePremium: boolean;
  featureLimit: number;
  usageWindow: UsageWindow;
  subscriptionStartAt?: number;
  perFeatureLimits?: Partial<Record<FeatureKey, number>>;
  expiresAt?: number;
  cancelAtPeriodEnd?: boolean;
  currentPeriodEnd?: number;
  subscriptionId?: string;
  stripeCustomerId?: string;
}

interface ActiveSubscriptionSelection {
  subscription: Doc<'billingSubscriptions'>;
  effectiveStatus: BillingStatus;
}

export function isOneOffPlan(planCode: BillingPlanCode): boolean {
  return isOneOffPlanCode(planCode);
}

/**
 * How long a recurring plan stays usable after its period end without a
 * renewal event: covers webhook delivery delays, not unpaid renewals (those
 * arrive as past_due and end access straight away).
 */
const RECURRING_GRACE_MS = 3 * DAY_MS;

/**
 * When a recurring plan stops granting access if no Stripe event renews it.
 * Without a stored period end (the renewal event never landed), the period is
 * assumed to be one billing interval from its start, so a missed
 * `customer.subscription.deleted` can never mean access forever.
 */
export function recurringAccessEndsAt(subscription: Doc<'billingSubscriptions'>): number {
  const periodEnd =
    subscription.currentPeriodEnd ??
    (subscription.currentPeriodStart ?? subscription.createdAt) + recurringIntervalMs(subscription.planCode);
  return periodEnd + RECURRING_GRACE_MS;
}

/** Status after read-time expiry: one-off plans end at expiresAt, recurring ones after their period plus grace. */
export function getEffectiveStatus(subscription: Doc<'billingSubscriptions'>, now: number): BillingStatus {
  if (!isLiveStatus(subscription.status)) return subscription.status;

  if (isOneOffPlan(subscription.planCode)) {
    return subscription.expiresAt && subscription.expiresAt <= now ? 'expired' : subscription.status;
  }

  return recurringAccessEndsAt(subscription) <= now ? 'expired' : subscription.status;
}

/**
 * Whether the row grants its plan at `now`: a live stored status that has not
 * lapsed at read time. Every "is this plan live" check goes through here.
 */
export function isLive(subscription: Doc<'billingSubscriptions'>, now: number): boolean {
  return isLiveStatus(getEffectiveStatus(subscription, now));
}

/** The best live row by plan priority, else the newest row; null when there is none. Rows newest first. */
export function pickActiveSubscription(
  subscriptions: readonly Doc<'billingSubscriptions'>[],
  now: number,
): ActiveSubscriptionSelection | null {
  const withStatus = subscriptions.map((subscription) => ({
    subscription,
    effectiveStatus: getEffectiveStatus(subscription, now),
  }));
  for (const planCode of PLAN_PRIORITY) {
    const active = withStatus.find((s) => s.subscription.planCode === planCode && isLiveStatus(s.effectiveStatus));
    if (active) return active;
  }
  return withStatus[0] ?? null;
}

async function subscriptionsOf(db: GenericDatabaseReader<DataModel>, userId: Id<'users'>) {
  return db
    .query('billingSubscriptions')
    .withIndex('by_user', (q) => q.eq('userId', userId))
    .order('desc')
    .collect();
}

export async function getUserActiveSubscription(
  db: GenericDatabaseReader<DataModel>,
  userId: Id<'users'>,
  now = Date.now(),
): Promise<ActiveSubscriptionSelection | null> {
  return pickActiveSubscription(await subscriptionsOf(db, userId), now);
}

/** The plan state a chargeback pauses and a won dispute puts back. */
export type SubscriptionSnapshot = Pick<
  Doc<'billingSubscriptions'>,
  'status' | 'expiresAt' | 'currentPeriodStart' | 'currentPeriodEnd' | 'cancelAtPeriodEnd'
>;
export type DisputeHold = NonNullable<Doc<'billingSubscriptions'>['disputeHold']>;

export function snapshotOf(state: SubscriptionSnapshot): SubscriptionSnapshot {
  return {
    status: state.status,
    expiresAt: state.expiresAt,
    currentPeriodStart: state.currentPeriodStart,
    currentPeriodEnd: state.currentPeriodEnd,
    cancelAtPeriodEnd: state.cancelAtPeriodEnd,
  };
}

/** A paused plan: access revoked (`canceled`) while `disputeHold` keeps what a won dispute restores. */
export function pausedFor(
  state: SubscriptionSnapshot,
  stripeDisputeId: string | undefined,
  pausedAt: number,
): { status: 'canceled'; disputeHold: DisputeHold } {
  return { status: 'canceled', disputeHold: { ...snapshotOf(state), stripeDisputeId, pausedAt } };
}

/** The plan state a won dispute puts back, with the hold cleared. */
export function restoredFrom(hold: DisputeHold): SubscriptionSnapshot & { disputeHold: undefined } {
  return { ...snapshotOf(hold), disputeHold: undefined };
}

/**
 * End a plan for good (refund, refused voucher, lost dispute, withdrawal): no
 * hold is left to restore, and the wall-clock stamp makes any Stripe event
 * created before now arrive out of order, so a stale replay cannot revive it.
 */
export async function revokeSubscription(
  db: GenericDatabaseWriter<DataModel>,
  subscription: Doc<'billingSubscriptions'>,
  now: number,
): Promise<void> {
  await db.patch(subscription._id, {
    status: 'canceled',
    disputeHold: undefined,
    lastStripeEventAt: now,
    updatedAt: now,
  });
}

/**
 * End a plan that may still grant access, or that a chargeback paused (a
 * `disputeHold` a won dispute would restore): withdrawals, admin refunds and
 * duplicate resolutions all end through here. A row already ended for good
 * is left as it is.
 */
export async function endPlan(
  db: GenericDatabaseWriter<DataModel>,
  subscription: Doc<'billingSubscriptions'>,
  now: number,
): Promise<void> {
  if (isLiveStatus(subscription.status) || subscription.disputeHold) await revokeSubscription(db, subscription, now);
}

/** A plan bought with a 100% coupon: Stripe recorded it as a voucher, not a payment. */
export async function isGiftSubscription(
  db: GenericDatabaseReader<DataModel>,
  subscription: Doc<'billingSubscriptions'>,
): Promise<boolean> {
  const sessionId = subscription.stripeCheckoutSessionId;
  if (!sessionId) return false;
  const voucher = await db
    .query('voucherRedemptions')
    .withIndex('by_session', (q) => q.eq('stripeCheckoutSessionId', sessionId))
    .first();
  return voucher?.status === 'confirmed';
}

/**
 * What an account gets, without the database: from its subscription rows
 * (newest first), its admin and tester flags, and the talk-pass windows it
 * holds (`null` when not read). Admins and active testers are unlimited; else
 * the best live plan; else Free, which a running talk pass replaces.
 * `getUserEntitlements` loads the inputs; the admin users list can call it too.
 */
export function entitlementsFrom(
  subscriptions: readonly Doc<'billingSubscriptions'>[],
  overrides: EntitlementOverrides,
  passWindows: readonly PassWindow[] | null,
  now: number,
): EntitlementResult {
  if (overrides.isAdmin) return unlimitedEntitlements();
  if (overrides.isTester && overrides.testerActivatedAt) {
    const expiresAt = overrides.testerActivatedAt + TESTER_DURATION_MS;
    if (now < expiresAt) return unlimitedEntitlements(expiresAt);
  }
  const active = pickActiveSubscription(subscriptions, now);
  const entitlements = active ? entitlementsFor(active.subscription, active.effectiveStatus, now) : freeEntitlements();
  // A lapsed or unknown plan grants Free; a talk pass running now replaces it.
  if (entitlements.planCode !== 'free' || !passWindows) return entitlements;
  const chain = passChainAt(passWindows, now);
  return chain ? livePassEntitlements(chain) : entitlements;
}

export async function getUserEntitlements(
  db: GenericDatabaseReader<DataModel>,
  userId: Id<'users'>,
  userLimits?: Doc<'userLimits'> | null,
  now = Date.now(),
  overrides: EntitlementOverrides = {},
): Promise<EntitlementResult> {
  return (await loadUserEntitlements(db, userId, userLimits, now, overrides)).entitlements;
}

/**
 * `getUserEntitlements` plus the talk-pass windows it read (`null` when no
 * pass could apply), so the same evaluation can hand them to
 * `freeAllowanceExclusions` instead of reading the licences again.
 */
export async function loadUserEntitlements(
  db: GenericDatabaseReader<DataModel>,
  userId: Id<'users'>,
  userLimits?: Doc<'userLimits'> | null,
  now = Date.now(),
  overrides: EntitlementOverrides = {},
): Promise<{ entitlements: EntitlementResult; passWindows: PassWindow[] | null }> {
  const subscriptions = await subscriptionsOf(db, userId);
  let entitlements = entitlementsFrom(subscriptions, overrides, null, now);
  let passWindows: PassWindow[] | null = null;
  // Talk-pass windows are read only when a pass could apply.
  if (entitlements.planCode === 'free') {
    passWindows = await heldLicenseWindows(db, userId, now);
    entitlements = entitlementsFrom(subscriptions, overrides, passWindows, now);
  }
  return { entitlements: applyBlock(entitlements, userLimits), passWindows };
}

/**
 * Apply an admin block to what the plan grants (`getUserEntitlements` and the
 * admin users list): admin and tester access is never blocked. Zero BOTH
 * featureLimit and every perFeatureLimit: callers that resolve a limit prefer
 * perFeatureLimits (resolveFeatureLimitWithAdminOverride), so leaving it intact
 * would let a blocked user's remainingByFeature stay > 0 and pass the user-MCP
 * soft pre-check (billing.getMyEntitlements consumer).
 */
export function applyBlock(
  entitlements: EntitlementResult,
  userLimits?: Pick<Doc<'userLimits'>, 'isBlocked'> | null,
): EntitlementResult {
  if (entitlements.usageWindow === 'unlimited' || !userLimits?.isBlocked) return entitlements;
  return { ...entitlements, featureLimit: 0, perFeatureLimits: BLOCKED_PER_FEATURE_LIMITS };
}

/** Whether a running talk pass replaces this plan: only Free or a lapsed plan. */
export function livePassCanReplace(isActive: boolean, planCode: BillingPlanCode): boolean {
  return !isActive || planCode === 'free';
}

/**
 * The `live_pass` plan while the user holds a running timed licence: advanced
 * model and LIVE_PASS limits. Overlapping licences are one pass: usage counts
 * from the earliest start of the chain that contains now and access ends at
 * its latest end (read-time, like one-off plans).
 */
export async function resolveLivePassEntitlements(
  db: GenericDatabaseReader<DataModel>,
  userId: Id<'users'>,
  now: number,
): Promise<EntitlementResult | null> {
  const chain = passChainAt(await heldLicenseWindows(db, userId, now), now);
  return chain ? livePassEntitlements(chain) : null;
}

function livePassEntitlements(chain: PassWindow): EntitlementResult {
  return { ...grantOf('live_pass'), status: 'active', subscriptionStartAt: chain.from, expiresAt: chain.to };
}

/**
 * When a subscription row granted access, or null when it never did: only an
 * active or trialing row grants access (incomplete, past_due, unpaid and the
 * rest never count), from its creation to the read-time end getEffectiveStatus
 * uses (expiresAt for one-off plans, period end plus grace for recurring ones).
 */
function subscriptionAccessRange(subscription: Doc<'billingSubscriptions'>, now: number): PassWindow | null {
  if (!isLiveStatus(subscription.status)) return null;
  const from = subscription.createdAt;
  if (isOneOffPlan(subscription.planCode)) {
    const to = resolveSubscriptionExpiresAt(
      subscription.planCode,
      subscription.createdAt,
      subscription.currentPeriodEnd,
    );
    return { from, to: subscription.expiresAt ?? to ?? now };
  }
  return { from, to: recurringAccessEndsAt(subscription) };
}

/**
 * The talk-pass windows whose usage does not spend the Free lifetime
 * allowance: windows that have started, in which no subscription of the user
 * was active (usage under a paid plan stays that plan's). Compute once per
 * evaluation and pass it to every feature count. `passWindows` are the
 * windows the evaluation already read (`loadUserEntitlements`); read here when
 * omitted or null.
 */
export async function freeAllowanceExclusions(
  db: GenericDatabaseReader<DataModel>,
  userId: Id<'users'>,
  now: number,
  passWindows?: readonly PassWindow[] | null,
): Promise<PassWindow[]> {
  const windows = (passWindows ?? (await heldLicenseWindows(db, userId, now))).filter(({ from }) => from < now);
  if (windows.length === 0) return [];
  const subscriptions = await db
    .query('billingSubscriptions')
    .withIndex('by_user', (q) => q.eq('userId', userId))
    .order('desc')
    .take(50);
  const paid = subscriptions
    .map((subscription) => subscriptionAccessRange(subscription, now))
    .filter((range): range is PassWindow => range !== null);
  return windows.filter((window) => !paid.some(({ from, to }) => from < window.to && to > window.from));
}

/**
 * `freeAllowanceExclusions` for an evaluation that already loaded the account:
 * the windows `loadUserEntitlements` read are reused. Empty off the lifetime
 * (Free) window, where nothing is excluded.
 */
export async function accountFreeAllowanceExclusions(
  db: GenericDatabaseReader<DataModel>,
  userId: Id<'users'>,
  account: { entitlements: Pick<EntitlementResult, 'usageWindow'>; passWindows?: readonly PassWindow[] | null },
  now: number,
): Promise<PassWindow[]> {
  if (account.entitlements.usageWindow !== 'lifetime') return [];
  return freeAllowanceExclusions(db, userId, now, account.passWindows);
}

/** What a plan grants while live, from the catalogue; billing fields come from the row. */
function grantOf(
  planCode: BillingPlanCode,
): Pick<
  EntitlementResult,
  'planCode' | 'modelTier' | 'canUsePremium' | 'featureLimit' | 'usageWindow' | 'perFeatureLimits'
> {
  const plan = PLAN_CATALOGUE[planCode];
  return {
    planCode,
    modelTier: plan.modelTier,
    canUsePremium: plan.modelTier === 'sonnet',
    featureLimit: planCode === 'free' ? 1 : BILLING_DEFAULT_FEATURE_LIMIT,
    usageWindow: plan.usageWindow,
    perFeatureLimits: plan.limits,
  };
}

/** The Free plan, for an account with no plan at all (signed out included). */
export function freeEntitlements(): EntitlementResult {
  return { ...grantOf('free'), status: 'none' };
}

/**
 * Admin and tester access is reported as the Elite plan and never counts usage
 * (`usageWindow: 'unlimited'`), so `perFeatureLimits` is display only. It must
 * still be the Elite table: the profile and the MCP `get_my_entitlements` show
 * these numbers next to the plan name, and an "Elite" account listing Premium
 * ceilings reads as a billing bug.
 */
function unlimitedEntitlements(expiresAt?: number): EntitlementResult {
  return {
    ...grantOf('elite_6m_1500'),
    status: 'active',
    usageWindow: 'unlimited',
    ...(expiresAt && { expiresAt }),
  };
}

/**
 * What one subscription row grants under `status` (its effective status):
 * its plan while live, the Free plan once it lapsed or for a code the
 * catalogue does not know. A one-off plan counts usage from its start, its
 * expiry minus its length; a recurring one from its current billing period start.
 */
export function entitlementsFor(
  subscription: Doc<'billingSubscriptions'>,
  status: BillingStatus,
  now: number,
): EntitlementResult {
  const billing = {
    cancelAtPeriodEnd: subscription.cancelAtPeriodEnd,
    currentPeriodEnd: subscription.currentPeriodEnd,
    subscriptionId: subscription.stripeSubscriptionId,
    stripeCustomerId: subscription.stripeCustomerId,
  };
  const plan = planOf(subscription.planCode);
  if (!plan || !isLiveStatus(status)) {
    return { ...grantOf('free'), status, expiresAt: subscription.expiresAt, ...billing };
  }
  const duration = oneOffDurationMs(subscription.planCode);
  return {
    ...grantOf(subscription.planCode),
    status,
    ...(duration !== undefined
      ? { subscriptionStartAt: (subscription.expiresAt ?? now) - duration, expiresAt: subscription.expiresAt }
      : // A recurring plan's month is its billing month (it renews "al final del mes ya pagado"),
        // not the calendar month: buying on the 30th must not reset the allowance on the 1st.
        { subscriptionStartAt: billingWindowStart(subscription, plan.term, now) }),
    ...billing,
  };
}

export async function getFeatureUsageCount(
  db: GenericDatabaseReader<DataModel>,
  userId: Id<'users'>,
  feature: FeatureKey,
  usageWindow: UsageWindow,
  now = Date.now(),
  subscriptionStartAt: number | undefined,
  /** The limit the count is compared with; counting stops there (see countFeatureUsageSince). */
  stopAt: number,
  /** `freeAllowanceExclusions` already read for this evaluation; read here when omitted. */
  exclusions?: readonly PassWindow[],
): Promise<number> {
  if (usageWindow === 'unlimited') {
    return 0;
  }

  // Bound the scan inside the index range so heavy users don't pay for their
  // full history on every save (this runs on every entitlement check).
  const since = usageWindowStart(usageWindow, subscriptionStartAt, now);
  // Free is a lifetime allowance: what the user did while holding a talk pass
  // was the pass's, so it does not spend the Free trial afterwards.
  const exclude = usageWindow === 'lifetime' ? (exclusions ?? (await freeAllowanceExclusions(db, userId, now))) : [];
  return countFeatureUsageSince(db, userId, feature, since, stopAt, exclude);
}

/** Start of the window a plan's usage counts from (0 for lifetime and unlimited). */
export function usageWindowStart(
  usageWindow: EntitlementResult['usageWindow'],
  subscriptionStartAt: number | undefined,
  now: number,
): number {
  switch (usageWindow) {
    case 'monthly':
      // The billing month a subscription resolved (billingWindowStart); the calendar month otherwise.
      return subscriptionStartAt ?? startOfCurrentMonthTimestamp(now);
    case 'subscription':
      return subscriptionStartAt ?? 0;
    default:
      return 0;
  }
}

/** Window of RESUME_EXTRACTS_PER_DAY (src/lib/constants/plan-limits.ts). */
export const RESUME_EXTRACT_WINDOW_MS = 24 * 60 * 60 * 1000;

/**
 * Persisted uses of `feature` since `since`, whatever the plan (the ceiling
 * reads this), counted up to `stopAt`: every caller only compares the count with
 * a limit, so rows past it change no answer and are not read. Pass `Infinity`
 * for the exact count.
 */
export async function countFeatureUsageSince(
  db: GenericDatabaseReader<DataModel>,
  userId: Id<'users'>,
  feature: FeatureKey,
  since: number,
  stopAt: number,
  /** Time ranges whose rows do not count (talk-pass windows, for the Free allowance). */
  exclude: ReadonlyArray<{ from: number; to: number }> = [],
): Promise<number> {
  if (stopAt <= 0) return 0;
  let count = 0;
  for await (const row of db
    .query(featureTableMap[feature])
    .withIndex('by_user_created', (q) => q.eq('userId', userId).gte('createdAt', since))) {
    if (exclude.length && isInsideWindows(row.createdAt, exclude)) continue;
    // A CV extraction is recorded as an assist but never spends one; this also
    // gives back the assist earlier extractions spent.
    if (feature === 'resumeBuilder' && (row as Doc<'resumeAssists'>).kind === 'extract') continue;
    if (++count >= stopAt) break;
  }
  return count;
}

/** CV extractions recorded since `since` (see RESUME_EXTRACTS_PER_DAY). */
export async function countResumeExtractsSince(
  db: GenericDatabaseReader<DataModel>,
  userId: Id<'users'>,
  since: number,
): Promise<number> {
  // Only whether the daily cap is reached matters: stop counting there.
  let count = 0;
  for await (const row of db
    .query('resumeAssists')
    .withIndex('by_user_created', (q) => q.eq('userId', userId).gte('createdAt', since))) {
    if (row.kind === 'extract' && ++count >= RESUME_EXTRACTS_PER_DAY) break;
  }
  return count;
}

export function resolveFeatureLimitWithAdminOverride(
  entitlements: EntitlementResult,
  userLimits: Doc<'userLimits'> | null,
  feature: FeatureKey,
): number {
  if (userLimits) {
    const limitField = FEATURE_LIMIT_FIELDS[feature];
    const override = userLimits[limitField];
    if (typeof override === 'number') {
      return override;
    }
  }

  const perFeatureLimit = entitlements.perFeatureLimits?.[feature];
  return perFeatureLimit ?? entitlements.featureLimit;
}

/**
 * Each tool's limit as the server enforces it: the admin override from
 * userLimits, else the plan limit; null when the account has no cap (unlimited
 * window or allowlisted email, where overrides do not apply). The billing page
 * and the admin users list both read this.
 */
export function limitByFeature(
  account: Pick<BillingAccount, 'entitlements' | 'userLimits' | 'allowlisted'>,
): Record<FeatureKey, number | null> {
  const unlimited = account.entitlements.usageWindow === 'unlimited' || account.allowlisted;
  return Object.fromEntries(
    FEATURE_KEYS.map((feature) => {
      if (unlimited) return [feature, null];
      const limit = resolveFeatureLimitWithAdminOverride(account.entitlements, account.userLimits, feature);
      return [feature, Number.isFinite(limit) ? limit : null];
    }),
  ) as Record<FeatureKey, number | null>;
}

/**
 * Whether an account with this (normalized) email holds a live plan it paid
 * for: a full-discount voucher (a gift) is not a paying customer.
 */
export async function isPayingEmail(db: GenericDatabaseReader<DataModel>, email: string): Promise<boolean> {
  const user = await db
    .query('users')
    .withIndex('email', (q) => q.eq('email', email))
    .first();
  if (!user) return false;
  const now = Date.now();
  const subscriptions = await db
    .query('billingSubscriptions')
    .withIndex('by_user', (q) => q.eq('userId', user._id))
    .order('desc')
    .take(50);
  for (const subscription of subscriptions) {
    if (isLive(subscription, now) && !(await isGiftSubscription(db, subscription))) return true;
  }
  return false;
}

/** The billing facts of one account: what plan limits, the Free trial and the voice quota read. */
export interface BillingAccount {
  user: Doc<'users'> | null;
  userLimits: Doc<'userLimits'> | null;
  entitlements: EntitlementResult;
  /** Email on the admin allowlist (`whitelistedEmails`): never Free, never capped by a plan. */
  allowlisted: boolean;
  /** Talk-pass windows read for `entitlements` (null when none could apply), for `freeAllowanceExclusions`. */
  passWindows?: PassWindow[] | null;
}

export async function loadBillingAccount(
  db: GenericDatabaseReader<DataModel>,
  userId: Id<'users'>,
  now = Date.now(),
): Promise<BillingAccount> {
  const [user, userLimits] = await Promise.all([
    db.get(userId),
    db
      .query('userLimits')
      .withIndex('by_user', (q) => q.eq('userId', userId))
      .first(),
  ]);
  const [{ entitlements, passWindows }, allowlisted] = await Promise.all([
    loadUserEntitlements(db, userId, userLimits, now, {
      isAdmin: user?.isAdmin,
      isTester: user?.isTester,
      testerActivatedAt: user?.testerActivatedAt,
    }),
    user?.email ? isEmailWhitelisted({ db }, user.email) : Promise.resolve(false),
  ]);
  return { user, userLimits, entitlements, allowlisted, passWindows };
}

/**
 * Whether the account is on the Free trial for `feature`: a lifetime usage
 * window (no active paid plan; admins and testers are unlimited), an email
 * off the allowlist, and no admin grant for the feature (`userLimits.<feature>Limit`
 * replaces the trial). The free CV Roast and Brand Boost previews, the voice
 * quota's trial flag and the pricing counters all read this, so they cannot disagree.
 */
export function isFreeTrialFor(
  feature: FeatureKey,
  account: Pick<BillingAccount, 'allowlisted'> & {
    entitlements: Pick<EntitlementResult, 'usageWindow'>;
    userLimits: Pick<Doc<'userLimits'>, FeatureLimitField> | null;
  },
): boolean {
  if (account.allowlisted) return false;
  if (typeof account.userLimits?.[FEATURE_LIMIT_FIELDS[feature]] === 'number') return false;
  return account.entitlements.usageWindow === 'lifetime';
}
