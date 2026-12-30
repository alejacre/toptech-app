import { ConvexError } from 'convex/values';
import type { GenericDatabaseReader } from 'convex/server';
import type { DataModel, Doc, Id } from '../_generated/dataModel';
import { AI_REFUSALS } from '../../src/lib/constants/ai-job-errors';
import {
  accountFreeAllowanceExclusions,
  countFeatureUsageSince,
  getFeatureUsageCount,
  resolveFeatureLimitWithAdminOverride,
  UNLIMITED_ACCOUNT_WINDOW_MS,
  unlimitedAccountCeiling,
  type BillingAccount,
} from './billingHelpers';
import { getFeatureLimitErrorMessage } from './featureHelpers';
import type { FeatureKey } from '../../src/lib/constants/plan-limits';

/**
 * Whether an account may start a paid AI call: not blocked, and (for a call
 * that spends a feature use) under its plan limit or, for an account the
 * product treats as unlimited, under the internal ceiling.
 * `aiJobs.create` and `aiUsageReservations.reserve` admit through here;
 * `voiceQuota` (minutes) reads the same block rule; `featureHelpers.validateAuthenticatedUser`
 * (feature saves) still applies it on its own.
 */

/** Shown when an admin blocked the account and gave no reason. */
export const ACCOUNT_BLOCKED_MESSAGE = 'Tu cuenta está bloqueada temporalmente.';

type BlockState = Pick<Doc<'userLimits'>, 'isBlocked' | 'blockedReason'> | null | undefined;

/**
 * Whether the account is blocked. `allowlisted` lets an allowlisted email past the
 * block, which only the quota-bearing paths do (they always did); every other
 * entry point refuses a blocked account whatever its email.
 */
export function isAccountBlocked(userLimits: BlockState, options: { allowlisted?: boolean } = {}): boolean {
  return (userLimits?.isBlocked ?? false) && !options.allowlisted;
}

/** Throw the admin's reason (or the default message) for a blocked account; see `isAccountBlocked`. */
export function assertNotBlocked(userLimits: BlockState, options: { allowlisted?: boolean } = {}): void {
  if (isAccountBlocked(userLimits, options)) {
    throw new Error(userLimits?.blockedReason || ACCOUNT_BLOCKED_MESSAGE);
  }
}

/** The account's `userLimits` row, for callers that need only the block. */
export async function loadUserLimits(
  db: GenericDatabaseReader<DataModel>,
  userId: Id<'users'>,
): Promise<Doc<'userLimits'> | null> {
  return await db
    .query('userLimits')
    .withIndex('by_user', (q) => q.eq('userId', userId))
    .first();
}

/** How an admitted feature use is counted. */
export type FeatureAdmission = { kind: 'plan' } | { kind: 'ceiling' };

/**
 * Admit one more use of `feature` with `inFlight` uses already running
 * (pending jobs and unexpired reservations, which bill when they finish).
 * Throws the plan's limit message, or the ceiling code (a ConvexError so it
 * survives to production clients, which translate it).
 */
export async function admitFeatureUse(
  db: GenericDatabaseReader<DataModel>,
  userId: Id<'users'>,
  account: BillingAccount,
  feature: FeatureKey,
  inFlight: number,
  now = Date.now(),
): Promise<FeatureAdmission> {
  const { entitlements, userLimits, allowlisted } = account;
  assertNotBlocked(userLimits, { allowlisted });
  const limit = resolveFeatureLimitWithAdminOverride(entitlements, userLimits, feature);
  if (allowlisted || entitlements.usageWindow === 'unlimited' || !Number.isFinite(limit)) {
    const ceiling = unlimitedAccountCeiling(feature);
    const used = await countFeatureUsageSince(db, userId, feature, now - UNLIMITED_ACCOUNT_WINDOW_MS, ceiling);
    if (used + inFlight >= ceiling) throw new ConvexError(AI_REFUSALS.usageCeiling);
    return { kind: 'ceiling' };
  }
  const used = await getFeatureUsageCount(
    db,
    userId,
    feature,
    entitlements.usageWindow,
    now,
    entitlements.subscriptionStartAt,
    limit,
    await accountFreeAllowanceExclusions(db, userId, account, now),
  );
  if (used + inFlight >= limit) throw new Error(getFeatureLimitErrorMessage(entitlements, limit));
  return { kind: 'plan' };
}
