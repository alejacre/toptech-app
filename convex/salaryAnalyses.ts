import { internalMutation, query, type MutationCtx } from './_generated/server';
import { salaryAnalysisOutputValidator } from './lib/aiOutputValidators';
import { v, type ObjectType } from 'convex/values';
import type { Doc, Id } from './_generated/dataModel';
import { getAuthUserId } from './auth';
import { getFeatureByIdForCurrentUser, validateAuthenticatedUser } from './lib/featureHelpers';
import { storedSalaryFormDataValidator } from './lib/validators';
import { isSalaryCurrencyAllowed, withSalaryContextDefaults } from '../src/lib/salary/config';
import { requireOwnedAiJob, requireOwnedJobApplication } from './lib/ownership';
import { afterFeatureRowInserted } from './lib/featureRows';

export const getMyRecent = query({
  args: {},
  handler: async (ctx) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) return [];

    const items = await ctx.db
      .query('salaryAnalyses')
      .withIndex('by_user', (q) => q.eq('userId', userId))
      .order('desc')
      .take(5);

    return items.map((s) => {
      const formData = withSalaryContextDefaults(s.formData);
      return {
        id: s._id,
        role: formData.role,
        location: formData.location,
        countryCode: formData.countryCode,
        currencyCode: formData.currencyCode,
        payPeriod: formData.payPeriod,
        locale: formData.locale,
        baseRange: s.analysis.baseRange,
        title: s.title,
        createdAt: s.createdAt,
      };
    });
  },
});

export const getById = query({
  args: { id: v.id('salaryAnalyses') },
  handler: async (ctx, { id }) => {
    const record = await getFeatureByIdForCurrentUser(ctx, id);
    if (!record) return null;
    return {
      ...record,
      formData: withSalaryContextDefaults(record.formData),
    };
  },
});

const saveArgs = {
  formData: storedSalaryFormDataValidator,
  analysis: salaryAnalysisOutputValidator,
  title: v.optional(v.string()),
  model: v.optional(v.string()),
  jobApplicationId: v.optional(v.id('jobApplications')),
  aiJobId: v.optional(v.id('aiJobs')),
};

type SalaryAnalysisFields = Omit<Doc<'salaryAnalyses'>, '_id' | '_creationTime' | 'userId' | 'createdAt'>;

/**
 * Normalize and insert one salary analysis and run its side effects. Callers
 * own authentication, quota and ownership (see `insertCvRoast`).
 */
export async function insertSalaryAnalysis(
  ctx: MutationCtx,
  userId: Id<'users'>,
  { formData, ...fields }: SalaryAnalysisFields,
): Promise<Id<'salaryAnalyses'>> {
  const normalizedFormData = withSalaryContextDefaults(formData);
  if (!isSalaryCurrencyAllowed(normalizedFormData.countryCode, normalizedFormData.currencyCode)) {
    throw new Error(
      `Currency ${normalizedFormData.currencyCode} is not supported for market ${normalizedFormData.countryCode}`,
    );
  }
  const analysisId = await ctx.db.insert('salaryAnalyses', {
    userId,
    formData: normalizedFormData,
    ...fields,
    createdAt: Date.now(),
  });
  await afterFeatureRowInserted(ctx, 'salaryAnalyses', userId);
  return analysisId;
}

async function saveHandler(ctx: MutationCtx, args: ObjectType<typeof saveArgs>): Promise<Id<'salaryAnalyses'>> {
  const userId = await validateAuthenticatedUser(ctx, 'salaryAnalyses');
  await Promise.all([
    requireOwnedJobApplication(ctx, userId, args.jobApplicationId),
    requireOwnedAiJob(ctx, userId, args.aiJobId, 'salary'),
  ]);

  if (args.aiJobId) {
    const existing = await ctx.db
      .query('salaryAnalyses')
      .withIndex('by_aiJobId', (q) => q.eq('aiJobId', args.aiJobId))
      .first();
    if (existing) return existing._id;
  }

  return await insertSalaryAnalysis(ctx, userId, args);
}

/**
 * Legacy user-MCP save, for a caller deployed before `aiJob.runSyncAndSave`
 * (which now saves the result inside Convex, through the feature-row path of
 * background jobs). Kept because its path is a contract. Internal: called with
 * the user's identity.
 */
export const saveForUser = internalMutation({ args: saveArgs, handler: saveHandler });

/**
 * Optional backfill for legacy rows. Read paths already apply the same
 * ES/EUR/annual/es defaults, so this migration can run page by page.
 */
export const backfillSalaryContexts = internalMutation({
  args: { cursor: v.optional(v.string()), dryRun: v.optional(v.boolean()) },
  returns: v.object({
    continueCursor: v.string(),
    isDone: v.boolean(),
    dryRun: v.boolean(),
    scanned: v.number(),
    eligible: v.number(),
    updated: v.number(),
  }),
  handler: async (ctx, { cursor, dryRun = true }) => {
    const page = await ctx.db.query('salaryAnalyses').paginate({
      cursor: cursor ?? null,
      numItems: 100,
    });
    let eligible = 0;
    let updated = 0;
    for (const row of page.page) {
      if (row.formData.countryCode && row.formData.currencyCode && row.formData.payPeriod && row.formData.locale) {
        continue;
      }
      eligible++;
      if (!dryRun) {
        await ctx.db.patch(row._id, {
          formData: withSalaryContextDefaults(row.formData),
        });
        updated++;
      }
    }
    return {
      continueCursor: page.continueCursor,
      isDone: page.isDone,
      dryRun,
      scanned: page.page.length,
      eligible,
      updated,
    };
  },
});
