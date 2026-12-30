import { internalMutation, query, type MutationCtx } from './_generated/server';
import { v, type ObjectType } from 'convex/values';
import type { Id } from './_generated/dataModel';
import { getAuthUserId } from './auth';
import { insertJobApplication } from './lib/jobApplicationWrite';
import { validateAuthenticatedUser } from './lib/featureHelpers';
import { requireOwnedJobApplication } from './lib/ownership';
import { jobFitOutputValidator } from './lib/aiOutputValidators';
import { deriveJobFitScore } from '../src/lib/ai/utils/job-fit-score';
import { afterFeatureRowInserted } from './lib/featureRows';

export const getByJobApplication = query({
  args: { jobApplicationId: v.id('jobApplications') },
  returns: v.union(
    v.object({ _id: v.id('jobFitResults'), ...jobFitOutputValidator.fields, createdAt: v.number() }),
    v.null(),
  ),
  handler: async (ctx, { jobApplicationId }) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) return null;

    const job = await ctx.db.get(jobApplicationId);
    if (!job || job.userId !== userId) return null;

    const result = await ctx.db
      .query('jobFitResults')
      .withIndex('by_jobApplication', (q) => q.eq('jobApplicationId', jobApplicationId))
      .order('desc')
      .first();

    if (!result) return null;

    return {
      _id: result._id,
      overallScore: result.overallScore,
      recommendation: result.recommendation,
      recommendationReasoning: result.recommendationReasoning,
      dimensions: result.dimensions,
      gaps: result.gaps,
      strengths: result.strengths,
      createdAt: result.createdAt,
    };
  },
});

const fitResultArgs = { ...jobFitOutputValidator.fields, model: v.optional(v.string()) };

type JobFitFields = ObjectType<typeof fitResultArgs> & {
  jobApplicationId: Id<'jobApplications'>;
  aiJobId?: Id<'aiJobs'>;
};

const clampScore = (score: number): number => Math.max(0, Math.min(100, Math.round(score)));

/**
 * Clamp and insert one fit result. Callers own authentication, quota and
 * ownership (see `insertCvRoast`). Scores are clamped to 0-100 (-1 keeps its
 * "not enough data" meaning) and gaps/strengths are capped at five. The
 * overall score and recommendation are derived here from the dimensions with
 * the prompt's weights and bands (`deriveJobFitScore`), never stored as the
 * model computed them, whichever path the result came by.
 */
export async function insertJobFitResult(
  ctx: MutationCtx,
  userId: Id<'users'>,
  raw: JobFitFields,
): Promise<Id<'jobFitResults'>> {
  const fields = deriveJobFitScore(raw);
  const id = await ctx.db.insert('jobFitResults', {
    userId,
    jobApplicationId: fields.jobApplicationId,
    overallScore: clampScore(fields.overallScore),
    recommendation: fields.recommendation,
    recommendationReasoning: fields.recommendationReasoning,
    dimensions: fields.dimensions.map((d) => ({ ...d, score: d.score === -1 ? -1 : clampScore(d.score) })),
    gaps: fields.gaps.slice(0, 5),
    strengths: fields.strengths.slice(0, 5),
    model: fields.model,
    aiJobId: fields.aiJobId,
    createdAt: Date.now(),
  });
  await afterFeatureRowInserted(ctx, 'jobFitResults', userId);
  return id;
}

const createApplicationArgs = {
  company: v.string(),
  role: v.string(),
  jobDescription: v.string(),
  ...fitResultArgs,
};

async function createApplicationAndSaveHandler(
  ctx: MutationCtx,
  { company, role, jobDescription, ...result }: ObjectType<typeof createApplicationArgs>,
): Promise<{ id: Id<'jobFitResults'>; jobApplicationId: Id<'jobApplications'> }> {
  const userId = await validateAuthenticatedUser(ctx, 'jobFitResults');
  // Same path as jobApplications.create: trim and length limits, the first
  // statusHistory entry and the jobApplication achievement.
  const jobApplicationId = await insertJobApplication(ctx, userId, 'saved', { company, role, jobDescription });
  const id = await insertJobFitResult(ctx, userId, { jobApplicationId, ...result });
  return { id, jobApplicationId };
}

const createApplicationReturns = v.object({
  id: v.id('jobFitResults'),
  jobApplicationId: v.id('jobApplications'),
});

/**
 * Legacy user-MCP save, for a caller deployed before `aiJob.runSyncAndSave`
 * (which now saves the fit inside Convex): create the tracker row and fit
 * result in one transaction so validation or quota failures cannot leave an
 * orphan job. Internal: called as the token's user.
 */
export const createApplicationAndSaveForUser = internalMutation({
  args: createApplicationArgs,
  returns: createApplicationReturns,
  handler: createApplicationAndSaveHandler,
});

const saveArgs = {
  jobApplicationId: v.id('jobApplications'),
  ...fitResultArgs,
};

async function saveHandler(
  ctx: MutationCtx,
  { jobApplicationId, ...result }: ObjectType<typeof saveArgs>,
): Promise<Id<'jobFitResults'>> {
  const userId = await validateAuthenticatedUser(ctx, 'jobFitResults');
  await requireOwnedJobApplication(ctx, userId, jobApplicationId);
  return await insertJobFitResult(ctx, userId, { jobApplicationId, ...result });
}

/**
 * Legacy user-MCP save for scoring an application the user already tracks,
 * for a caller deployed before `aiJob.runSyncAndSave`: quota through
 * `validateAuthenticatedUser`, the application must be the caller's own.
 * Internal: called as the token's user.
 */
export const saveForUser = internalMutation({
  args: saveArgs,
  returns: v.id('jobFitResults'),
  handler: saveHandler,
});
