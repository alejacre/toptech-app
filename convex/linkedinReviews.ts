import { internalMutation, query, type MutationCtx } from './_generated/server';
import { linkedinAnalysisOutputValidator } from './lib/aiOutputValidators';
import { ConvexError, v, type ObjectType } from 'convex/values';
import type { Doc, Id } from './_generated/dataModel';
import { getAuthUserId } from './auth';
import { getFeatureByIdForCurrentUser, validateAuthenticatedUser } from './lib/featureHelpers';
import { loadBillingAccount, type BillingAccount } from './lib/billingHelpers';
import { runsAsFreePreview } from './lib/freePreview';
import { truncateForFreePreview } from '../src/lib/billing/free-preview';
import { requireOwnedAiJob } from './lib/ownership';
import { afterFeatureRowInserted } from './lib/featureRows';

export const getMyRecent = query({
  args: {},
  handler: async (ctx) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) return [];

    const items = await ctx.db
      .query('linkedinReviews')
      .withIndex('by_user', (q) => q.eq('userId', userId))
      .order('desc')
      .take(5);

    return items.map((l) => ({
      id: l._id,
      score: l.analysis.overallScore,
      verdict: l.analysis.sevenSecondVerdict.slice(0, 100),
      title: l.title,
      createdAt: l.createdAt,
    }));
  },
});

export const getById = query({
  args: { id: v.id('linkedinReviews') },
  handler: async (ctx, { id }) => getFeatureByIdForCurrentUser(ctx, id),
});

const saveArgs = {
  hasScreenshot: v.optional(v.boolean()),
  profileData: v.object({
    headline: v.optional(v.string()),
    about: v.optional(v.string()),
    currentRole: v.optional(v.string()),
    currentCompany: v.optional(v.string()),
    skills: v.optional(v.string()),
    hasPhoto: v.boolean(),
    hasBanner: v.boolean(),
    targetRole: v.optional(v.string()),
  }),
  analysis: linkedinAnalysisOutputValidator,
  title: v.optional(v.string()),
  model: v.optional(v.string()),
  aiJobId: v.optional(v.id('aiJobs')),
  // Free plan: the count aiJob.runSync computed when it cut the review (see cutForLegacySave).
  freePreview: v.optional(v.object({ lockedCount: v.number() })),
};

type LinkedInReviewFields = Omit<Doc<'linkedinReviews'>, '_id' | '_creationTime' | 'userId' | 'createdAt'>;

/**
 * Insert one LinkedIn review and run its side effects. Callers own
 * authentication, quota and ownership (see `insertCvRoast`).
 */
export async function insertLinkedInReview(
  ctx: MutationCtx,
  userId: Id<'users'>,
  fields: LinkedInReviewFields,
): Promise<Id<'linkedinReviews'>> {
  const reviewId = await ctx.db.insert('linkedinReviews', { userId, ...fields, createdAt: Date.now() });
  await afterFeatureRowInserted(ctx, 'linkedinReviews', userId);
  return reviewId;
}

/**
 * Whatever analysis the legacy save receives, a preview account stores only
 * the preview. `runSync` already cut it and passed the count it took from the
 * full list (re-counting the cut list gives 0); a result it cut stays a
 * preview even if the plan changed since.
 */
function cutForLegacySave(
  analysis: Record<string, unknown>,
  options: { cutCount?: { lockedCount: number }; account: BillingAccount },
): { analysis: Record<string, unknown>; freePreview?: { lockedCount: number } } {
  const { cutCount, account } = options;
  if (!cutCount && !runsAsFreePreview('linkedin', account)) return { analysis };
  const { result, freePreview } = truncateForFreePreview('linkedin', analysis);
  const lockedCount =
    cutCount && Number.isInteger(cutCount.lockedCount) && cutCount.lockedCount >= 0
      ? cutCount.lockedCount
      : (freePreview?.lockedCount ?? 0);
  return { analysis: result, freePreview: { lockedCount } };
}

async function saveHandler(ctx: MutationCtx, args: ObjectType<typeof saveArgs>): Promise<Id<'linkedinReviews'>> {
  const userId = await validateAuthenticatedUser(ctx, 'linkedinReviews');

  // Idempotency: if a review already exists for this aiJobId, return it.
  if (args.aiJobId) {
    const existing = await ctx.db
      .query('linkedinReviews')
      .withIndex('by_aiJobId', (q) => q.eq('aiJobId', args.aiJobId))
      .first();
    if (existing) {
      if (existing.userId !== userId) {
        throw new ConvexError('LinkedIn review does not belong to this user');
      }
      return existing._id;
    }
  }
  await requireOwnedAiJob(ctx, userId, args.aiJobId, 'linkedin');

  const { freePreview: cutCount, ...fields } = args;
  const cut = cutForLegacySave(fields.analysis as Record<string, unknown>, {
    cutCount,
    account: await loadBillingAccount(ctx.db, userId),
  });
  return await insertLinkedInReview(ctx, userId, {
    ...fields,
    analysis: cut.analysis as Doc<'linkedinReviews'>['analysis'],
    ...(cut.freePreview && { freePreview: cut.freePreview }),
  });
}

/**
 * Legacy user-MCP save, for a caller deployed before `aiJob.runSyncAndSave`
 * (which now saves the result inside Convex, through the feature-row path of
 * background jobs). Kept because its path is a contract. Internal: called with
 * the user's identity.
 */
export const saveForUser = internalMutation({ args: saveArgs, handler: saveHandler });
