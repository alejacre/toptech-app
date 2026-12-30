import { internalMutation, query, type MutationCtx } from './_generated/server';
import { v, type ObjectType } from 'convex/values';
import type { Doc, Id } from './_generated/dataModel';
import { getAuthUserId } from './auth';
import { getFeatureByIdForCurrentUser, validateAuthenticatedUser } from './lib/featureHelpers';
import { requireOwnedAiJob, requireOwnedJobApplication } from './lib/ownership';
import { afterFeatureRowInserted } from './lib/featureRows';

const saveArgs = {
  company: v.string(),
  role: v.string(),
  jobDescription: v.optional(v.string()),
  cvContent: v.optional(v.string()),
  tone: v.string(),
  locale: v.string(),
  letter: v.string(),
  keyMatches: v.array(v.string()),
  suggestions: v.array(v.string()),
  jobApplicationId: v.optional(v.id('jobApplications')),
  model: v.optional(v.string()),
  aiJobId: v.optional(v.id('aiJobs')),
};

type CoverLetterFields = Omit<Doc<'coverLetters'>, '_id' | '_creationTime' | 'userId' | 'createdAt'>;

/**
 * Insert one cover letter and run its side effects. Callers own
 * authentication, quota and ownership (see `insertCvRoast`).
 */
export async function insertCoverLetter(
  ctx: MutationCtx,
  userId: Id<'users'>,
  fields: CoverLetterFields,
): Promise<Id<'coverLetters'>> {
  const id = await ctx.db.insert('coverLetters', { userId, ...fields, createdAt: Date.now() });
  await afterFeatureRowInserted(ctx, 'coverLetters', userId);
  return id;
}

async function saveHandler(ctx: MutationCtx, args: ObjectType<typeof saveArgs>): Promise<Id<'coverLetters'>> {
  const userId = await validateAuthenticatedUser(ctx, 'coverLetters');
  await Promise.all([
    requireOwnedJobApplication(ctx, userId, args.jobApplicationId),
    requireOwnedAiJob(ctx, userId, args.aiJobId, 'coverLetter'),
  ]);

  if (args.aiJobId) {
    const existing = await ctx.db
      .query('coverLetters')
      .withIndex('by_aiJobId', (q) => q.eq('aiJobId', args.aiJobId))
      .first();
    if (existing) return existing._id;
  }

  return await insertCoverLetter(ctx, userId, args);
}

/**
 * Legacy user-MCP save, for a caller deployed before `aiJob.runSyncAndSave`
 * (which now saves the result inside Convex, through the feature-row path of
 * background jobs). Kept because its path is a contract. Internal: called with
 * the user's identity.
 */
export const saveForUser = internalMutation({ args: saveArgs, handler: saveHandler });

export const getMyRecent = query({
  args: {},
  handler: async (ctx) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) return [];

    const items = await ctx.db
      .query('coverLetters')
      .withIndex('by_user', (q) => q.eq('userId', userId))
      .order('desc')
      .take(5);

    return items.map((r) => ({
      id: r._id,
      company: r.company,
      role: r.role,
      tone: r.tone,
      createdAt: r.createdAt,
    }));
  },
});

/** One saved letter in full, owner-only (another user's id reads as null), like the other feature getById queries. */
export const getById = query({
  args: { id: v.id('coverLetters') },
  handler: async (ctx, { id }) => getFeatureByIdForCurrentUser(ctx, id),
});
