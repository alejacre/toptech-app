import { internalMutation, query, type MutationCtx } from './_generated/server';
import { v, type ObjectType } from 'convex/values';
import type { Doc, Id } from './_generated/dataModel';
import { validateAuthenticatedUser } from './lib/featureHelpers';
import { assertNotBlocked, loadUserLimits } from './lib/aiAdmission';
import { getAuthUserId } from '@convex-dev/auth/server';
import { requireAuthenticatedUser } from './lib/authHelpers';
import { requireOwnedAiJob, requireOwnedCvRoast, requireOwnedJobApplication } from './lib/ownership';
import { assertPersistableResumeOutput } from './lib/resumeOutputGate';
import { resumeBuilderOutputValidator } from './lib/aiOutputValidators';
import { extractAllowedPlaceholdersFromUserMessage } from '../src/lib/ai/utils/validate-resume-builder-grounding';
import { afterFeatureRowInserted } from './lib/featureRows';

/**
 * Legacy one-shot results, listed so they can be imported into "Mi CV". The
 * table is otherwise read-only for the web app; the user MCP still saves here.
 */
export const getMyRecent = query({
  args: {},
  handler: async (ctx) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) return [];
    const rows = await ctx.db
      .query('generatedResumes')
      .withIndex('by_user_created', (q) => q.eq('userId', userId))
      .order('desc')
      .take(10);
    return rows.map((r) => ({
      id: r._id,
      createdAt: r.createdAt,
      sectionCount: r.sections?.length ?? r.experiences?.length ?? 0,
      targetRole: r.extras?.targetRole ?? null,
      roastId: r.roastId ?? null,
    }));
  },
});

const saveArgs = {
  roastId: v.id('cvRoasts'),
  ...resumeBuilderOutputValidator.fields,
  locale: v.string(),
  modelUsed: v.optional(v.string()),
  jobApplicationId: v.optional(v.id('jobApplications')),
  aiJobId: v.optional(v.id('aiJobs')),
};

async function saveHandler(ctx: MutationCtx, args: ObjectType<typeof saveArgs>): Promise<Id<'generatedResumes'>> {
  const authenticatedUserId = await requireAuthenticatedUser(ctx);
  if (args.aiJobId) {
    const existing = await ctx.db
      .query('generatedResumes')
      .withIndex('by_aiJobId', (q) => q.eq('aiJobId', args.aiJobId))
      .first();
    if (existing) {
      if (existing.userId !== authenticatedUserId) throw new Error('Generated resume not found');
      return existing._id;
    }
  }

  // A completed builder job already spent its slot: completeJob recorded the
  // resumeAssists row this feature bills by. Re-checking the quota here would
  // count that row again and reject the save of the user's last allowed run.
  const ownedJob = args.aiJobId ? await ctx.db.get(args.aiJobId) : null;
  const billedAtCompletion =
    ownedJob?.userId === authenticatedUserId &&
    ownedJob.type === 'resumeBuilder' &&
    ownedJob.status === 'completed' &&
    ownedJob.resumeContext !== undefined;
  const userId = billedAtCompletion
    ? await requireUnblockedUser(ctx, authenticatedUserId)
    : await validateAuthenticatedUser(ctx, 'generatedResumes');
  await Promise.all([
    requireOwnedCvRoast(ctx, userId, args.roastId),
    requireOwnedJobApplication(ctx, userId, args.jobApplicationId),
    requireOwnedAiJob(ctx, userId, args.aiJobId, 'resumeBuilder'),
  ]);
  if (
    args.sections.length === 0 ||
    args.atsKeywords.length === 0 ||
    args.sections.some(
      (section) =>
        !section.sectionName.trim() ||
        !section.improvedText.trim() ||
        section.tips.length === 0 ||
        section.tips.some((tip) => !tip.trim()),
    )
  ) {
    throw new Error('Generated resume output is incomplete');
  }
  // Never trust the caller to have gone through the aiJob gate. Re-run the
  // finite invariant contract before persisting. The placeholder allowlist
  // comes from the owned job's server-stored prompt (the same source the full
  // gate used), never from caller input; without a job the strict empty
  // allowlist applies.
  const allowedPlaceholders = ownedJob ? extractAllowedPlaceholdersFromUserMessage(ownedJob.userMessage) : [];
  assertPersistableResumeOutput(
    'resumeBuilder',
    { sections: args.sections, atsKeywords: args.atsKeywords },
    { allowedPlaceholders },
  );

  const id = await ctx.db.insert('generatedResumes', {
    userId,
    roastId: args.roastId,
    sections: args.sections,
    atsKeywords: args.atsKeywords,
    locale: args.locale,
    modelUsed: args.modelUsed,
    jobApplicationId: args.jobApplicationId,
    aiJobId: args.aiJobId,
    createdAt: Date.now(),
  });
  await afterFeatureRowInserted(ctx, 'generatedResumes', userId);
  return id;
}

async function requireUnblockedUser(ctx: MutationCtx, userId: Id<'users'>): Promise<Id<'users'>> {
  assertNotBlocked(await loadUserLimits(ctx.db, userId));
  return userId;
}

/**
 * Legacy save that takes the sections from its caller, for a caller deployed
 * before `saveFromJobForUser`. Kept because its path is a contract; it re-runs
 * the output gate because its input did not come from the job.
 */
export const saveForUser = internalMutation({ args: saveArgs, handler: saveHandler });

/**
 * The user MCP's hand-off of a completed Resume Builder job: the row is built
 * from the job's own result, which already passed the output gate, so nothing
 * the caller sends becomes resume text. A job created with a resumeContext was
 * billed when it completed (its resumeAssists row); one without spends its use
 * here. Idempotent per job. Internal: called with the user's identity.
 */
export const saveFromJobForUser = internalMutation({
  args: { aiJobId: v.id('aiJobs'), roastId: v.id('cvRoasts'), locale: v.string() },
  returns: v.id('generatedResumes'),
  handler: async (ctx, { aiJobId, roastId, locale }) => {
    const authenticatedUserId = await requireAuthenticatedUser(ctx);
    const existing = await ctx.db
      .query('generatedResumes')
      .withIndex('by_aiJobId', (q) => q.eq('aiJobId', aiJobId))
      .first();
    if (existing) {
      if (existing.userId !== authenticatedUserId) throw new Error('Generated resume not found');
      return existing._id;
    }
    const job = await ctx.db.get(aiJobId);
    if (!job || job.userId !== authenticatedUserId || job.type !== 'resumeBuilder') {
      throw new Error('AI job not found');
    }
    if (job.status !== 'completed' || !job.result || !job.modelUsed) throw new Error('AI job has no result');
    const userId =
      job.resumeContext !== undefined
        ? await requireUnblockedUser(ctx, authenticatedUserId)
        : await validateAuthenticatedUser(ctx, 'generatedResumes');
    await requireOwnedCvRoast(ctx, userId, roastId);
    const { sections, atsKeywords } = job.result as Pick<Doc<'generatedResumes'>, 'sections' | 'atsKeywords'>;
    const id = await ctx.db.insert('generatedResumes', {
      userId,
      roastId,
      sections,
      atsKeywords,
      locale,
      modelUsed: job.modelUsed,
      aiJobId,
      createdAt: Date.now(),
    });
    await afterFeatureRowInserted(ctx, 'generatedResumes', userId);
    return id;
  },
});
