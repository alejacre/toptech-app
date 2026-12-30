import { ConvexError } from 'convex/values';
import { AI_REFUSALS } from './aiJobErrors';
import type { MutationCtx, QueryCtx } from '../_generated/server';
import { isEmailWhitelisted } from './emailWhitelist';
import type { Id } from '../_generated/dataModel';
import { requireAuthenticatedUser } from './authHelpers';
import { getAuthUserId } from '../auth';
import {
  accountFreeAllowanceExclusions,
  countFeatureUsageSince,
  getFeatureUsageCount,
  loadUserEntitlements,
  isFreeTrialFor,
  loadBillingAccount,
  resolveFeatureLimitWithAdminOverride,
  UNLIMITED_ACCOUNT_WINDOW_MS,
  unlimitedAccountCeiling,
  type EntitlementResult,
  type FeatureTable,
} from './billingHelpers';
import type { FeatureKey } from '../../src/lib/constants/plan-limits';
import type { FreePreviewJobType } from '../../src/lib/billing/free-preview';

interface FeatureRecord {
  userId: Id<'users'>;
}

const tableToFeatureMap: Record<FeatureTable, FeatureKey> = {
  cvRoasts: 'cvRoast',
  salaryAnalyses: 'salary',
  linkedinReviews: 'linkedin',
  mockInterviews: 'mockInterview',
  coverLetters: 'coverLetter',
  generatedResumes: 'resumeBuilder',
  resumeAssists: 'resumeBuilder',
  jobFitResults: 'jobFit',
  selfMaps: 'selfMapping',
};

/**
 * Fetch a feature record by ID, but only if it belongs to the authenticated user.
 * Returns null if unauthenticated or the record belongs to a different user.
 */
export async function getFeatureByIdForCurrentUser<T extends FeatureTable>(ctx: QueryCtx, id: Id<T>) {
  const userId = await getAuthUserId(ctx);
  if (!userId) return null;

  const record = await ctx.db.get(id);
  if (!record) return null;

  const { userId: recordUserId } = record as unknown as FeatureRecord;
  if (recordUserId !== userId) return null;

  const user = await ctx.db.get(userId);
  return { ...record, email: user?.email };
}

type FeatureUsageState =
  | { userId: Id<'users'>; kind: 'ceiling'; limit: number; used: number }
  | {
      userId: Id<'users'>;
      kind: 'plan';
      limit: number;
      used: number;
      entitlements: EntitlementResult;
    };

/**
 * An account the product treats as unlimited is measured against the internal
 * ceiling instead: rolling 30 days, three times the Elite limit.
 */
async function ceilingState(ctx: MutationCtx, userId: Id<'users'>, feature: FeatureKey): Promise<FeatureUsageState> {
  const limit = unlimitedAccountCeiling(feature);
  const used = await countFeatureUsageSince(ctx.db, userId, feature, Date.now() - UNLIMITED_ACCOUNT_WINDOW_MS, limit);
  return { userId, kind: 'ceiling', limit, used };
}

/**
 * Resolve the authenticated user's current usage state for one feature.
 * Whitelisted users bypass blocks and plan limits, matching existing product
 * behavior, but not the internal ceiling.
 */
async function getFeatureUsageState(ctx: MutationCtx, table: FeatureTable): Promise<FeatureUsageState> {
  const userId = await requireAuthenticatedUser(ctx);
  const user = await ctx.db.get(userId);
  const feature = tableToFeatureMap[table];

  // Whitelisted: no block, no plan limit, only the internal ceiling.
  if (user?.email && (await isEmailWhitelisted(ctx, user.email))) {
    return ceilingState(ctx, userId, feature);
  }

  // Check user limits and blocks
  const userLimits = await ctx.db
    .query('userLimits')
    .withIndex('by_user', (q) => q.eq('userId', userId))
    .first();

  if (userLimits?.isBlocked) {
    throw new Error(userLimits.blockedReason || 'Tu cuenta está bloqueada temporalmente.');
  }

  // Validate feature usage against limits
  const overrides = {
    isAdmin: user?.isAdmin,
    isTester: user?.isTester,
    testerActivatedAt: user?.testerActivatedAt,
  };

  const now = Date.now();
  const evaluation = await loadUserEntitlements(ctx.db, userId, userLimits, now, overrides);
  const { entitlements } = evaluation;

  const limit = resolveFeatureLimitWithAdminOverride(entitlements, userLimits, feature);
  if (entitlements.usageWindow === 'unlimited' || !Number.isFinite(limit)) {
    return ceilingState(ctx, userId, feature);
  }

  const used = await getFeatureUsageCount(
    ctx.db,
    userId,
    feature,
    entitlements.usageWindow,
    now,
    entitlements.subscriptionStartAt,
    limit,
    await accountFreeAllowanceExclusions(ctx.db, userId, evaluation, now),
  );

  return { userId, kind: 'plan', limit, used, entitlements };
}

function limitError(state: FeatureUsageState): Error {
  // The ceiling is a code (ConvexError keeps it in production) that the routes and the MCP translate.
  if (state.kind === 'ceiling') return new ConvexError(AI_REFUSALS.usageCeiling);
  return new Error(getFeatureLimitErrorMessage(state.entitlements, state.limit));
}

/**
 * Validate authenticated user and check persisted feature usage.
 */
export async function validateAuthenticatedUser(ctx: MutationCtx, table: FeatureTable): Promise<Id<'users'>> {
  const state = await getFeatureUsageState(ctx, table);
  if (state.used < state.limit) return state.userId;

  throw limitError(state);
}

/**
 * Reserve capacity for a new asynchronous job by counting pending/processing
 * jobs in addition to persisted results. The caller performs the aiJobs insert
 * in the same mutation, so concurrent creates are serialized atomically.
 */
export async function validateAdditionalFeatureUsage(
  ctx: MutationCtx,
  table: FeatureTable,
  additionalUsage: number,
): Promise<Id<'users'>> {
  const state = await getFeatureUsageState(ctx, table);
  if (state.used + additionalUsage < state.limit) return state.userId;

  throw limitError(state);
}

/**
 * Whether the account gets the Free plan's partial result for a preview job
 * type (see `isFreeTrialFor`). For callers that have not loaded the account;
 * aiJobs.create reuses the account it already loaded.
 */
export async function isFreePreviewAccount(
  ctx: QueryCtx | MutationCtx,
  userId: Id<'users'>,
  feature: FreePreviewJobType,
): Promise<boolean> {
  return isFreeTrialFor(feature, await loadBillingAccount(ctx.db, userId));
}

export function getFeatureLimitErrorMessage(entitlements: { planCode: string; status: string }, limit: number): string {
  const planMessages: Record<string, string> = {
    followup_monthly_1999: 'Has alcanzado tu límite mensual del plan Follow-up. Pásate a Pro para más acceso.',
    pro_3m_150: 'Has alcanzado tu límite de usos para el periodo Pro. Renueva para seguir con acceso.',
  };

  if (planMessages[entitlements.planCode]) {
    return planMessages[entitlements.planCode];
  }

  if (entitlements.status === 'expired') {
    return 'Tu plan ha expirado. Renueva para seguir con acceso.';
  }

  if (limit === 0) {
    return 'Esta herramienta no está disponible en el plan Gratis. Suscríbete para acceder.';
  }

  const plural = limit !== 1 ? 's' : '';
  return `Has alcanzado tu límite de ${limit} uso${plural} para esta herramienta. Actualiza tu plan para más acceso.`;
}
