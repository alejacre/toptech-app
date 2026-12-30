import { internalMutation, internalQuery, query, mutation } from './_generated/server';
import { internal } from './_generated/api';
import { v } from 'convex/values';
import { getAuthUserId } from './auth';
import { loadBillingAccount } from './lib/billingHelpers';
import { salaryJobContextValidator } from './lib/validators';
import { resumeJobContextValidator } from './lib/resumeDocumentValidators';
import { aiJobPersistContextValidator } from './lib/aiJobPersistContext';
import { aiUsageTotalsValidator } from './lib/aiSpend';
import { onboardingProfileArgs } from './lib/onboardingProfile';
import { runsAsFreePreview } from './lib/freePreview';
import { FREE_PREVIEW_JOB_TYPES } from '../src/lib/constants/ai-job-types';
import { requireBridgeSecret } from './lib/bridgeAuth';
import { createJob } from './lib/aiJobs/create';
import { MAX_DISCARDED_IMAGES, deleteUnusedImages } from './lib/aiJobs/images';
import { findLatestActiveJob } from './lib/aiJobs/activeJobs';
import { assertUnderFailedJobCap, recordSyncFailure as recordSyncFailureOf } from './lib/aiJobs/failedAttempts';
import * as lifecycle from './lib/aiJobs/lifecycle';
import * as mcpHandoff from './lib/aiJobs/mcpHandoff';
import { sweepPayloadRetention } from './lib/aiJobs/retention';

/**
 * The persisted AI job: its public and internal entry points. Each concern
 * lives in `lib/aiJobs/`: `create` (admission and start), `lifecycle` (the
 * status chokepoint, completion and the watchdog), `resumeBilling`,
 * `failedAttempts`, `mcpHandoff` and `retention`. What a job type is lives in
 * `src/lib/constants/ai-job-types.ts`.
 */

export { MAX_FAILED_AI_JOBS_PER_DAY } from './lib/aiJobs/failedAttempts';

/** The sync MCP path's pre-check (`aiJob.runSync`), against the same cap as `create`. */
export const checkFailedAttemptCap = internalQuery({
  args: { userId: v.id('users') },
  returns: v.null(),
  handler: async (ctx, { userId }) => {
    await assertUnderFailedJobCap(ctx, userId, Date.now());
    return null;
  },
});

/** Count one failed sync MCP call toward the cap. */
export const recordSyncFailure = internalMutation({
  args: { userId: v.id('users') },
  returns: v.null(),
  handler: async (ctx, { userId }) => {
    await recordSyncFailureOf(ctx, userId);
    return null;
  },
});

/** Whether a sync (user MCP) result of a preview job type must be cut to the free preview. */
export const isFreePreviewUser = internalQuery({
  args: { userId: v.id('users'), feature: v.union(...FREE_PREVIEW_JOB_TYPES.map((type) => v.literal(type))) },
  handler: async (ctx, { userId, feature }) => runsAsFreePreview(feature, await loadBillingAccount(ctx.db, userId)),
});

export const getJob = internalQuery({
  args: { jobId: v.id('aiJobs') },
  handler: async (ctx, { jobId }) => {
    return await ctx.db.get(jobId);
  },
});

/**
 * Internal user-MCP status read. The deploy-key caller passes the user id
 * derived from the validated OAuth token; the query still verifies ownership
 * before returning the private persistence context.
 */
export const getMcpJob = internalQuery({
  args: { jobId: v.id('aiJobs'), userId: v.id('users') },
  handler: async (ctx, { jobId, userId }) => {
    const job = await ctx.db.get(jobId);
    if (!job || job.userId !== userId || !job.mcpContext) return null;
    return {
      status: job.status,
      type: job.type,
      result: job.result,
      modelUsed: job.modelUsed,
      error: job.error,
      mcpContext: job.mcpContext,
      mcpResultId: job.mcpResultId,
      resultId: job.resultId,
      mcpFinalizedAt: job.mcpFinalizedAt,
    };
  },
});

/**
 * Returns the latest pending/processing job of a given type for the current user.
 * Used to resume an in-flight job after reload or to prevent duplicate submissions.
 */
export const getLatestActive = query({
  // `jobApplicationId` narrows it to a job created for that application
  // (Job Fit runs one analysis per application).
  args: { type: v.string(), jobApplicationId: v.optional(v.id('jobApplications')) },
  handler: async (ctx, { type, jobApplicationId }) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) return null;

    const job = await findLatestActiveJob(ctx, userId, type, jobApplicationId);

    return job
      ? {
          jobId: job._id,
          status: job.status,
          createdAt: job.createdAt,
          salaryContext: job.salaryContext,
        }
      : null;
  },
});

const jobStatus = v.union(v.literal('pending'), v.literal('processing'), v.literal('completed'), v.literal('failed'));

/**
 * Start a pending job (`processing`). Terminal states are written only by
 * `completeJob`, `failJob` and the watchdog, through the lifecycle's single
 * chokepoint; any other status is refused. False tells the caller to stop.
 */
export const updateStatus = internalMutation({
  args: {
    jobId: v.id('aiJobs'),
    status: jobStatus,
    error: v.optional(v.string()),
  },
  returns: v.boolean(),
  handler: async (ctx, { jobId, status }) => {
    if (status !== 'processing') throw new Error('updateStatus only starts a job');
    return await lifecycle.startJob(ctx, jobId);
  },
});

/** Watchdog (crons): fail jobs stuck in pending/processing. */
export const failStuckJobs = internalMutation({
  args: {},
  handler: (ctx) => lifecycle.failStuckJobs(ctx),
});

export const completeJob = internalMutation({
  args: {
    jobId: v.id('aiJobs'),
    result: v.any(),
    modelUsed: v.string(),
    // Optional so an in-flight action deployed before the ledger still completes.
    usage: v.optional(aiUsageTotalsValidator),
  },
  handler: (ctx, args) => lifecycle.completeJob(ctx, args),
});

export const failJob = internalMutation({
  args: {
    jobId: v.id('aiJobs'),
    error: v.string(),
    errorDetail: v.optional(v.string()),
    usage: v.optional(aiUsageTotalsValidator),
  },
  handler: (ctx, args) => lifecycle.failJob(ctx, args),
});

/**
 * Mark an asynchronous MCP job as handed off to its durable feature record.
 * Returns true only for the first finalizer so completion/error analytics stay
 * idempotent even when an MCP client polls concurrently or retries.
 */
export const finalizeMcpJob = internalMutation({
  args: {
    jobId: v.id('aiJobs'),
    userId: v.id('users'),
    resultId: v.optional(v.string()),
  },
  handler: (ctx, args) => mcpHandoff.finalizeMcpJob(ctx, args),
});

/**
 * The user MCP's onboarding profile hand-off in one transaction. Convex
 * serializes concurrent calls, so only the first saves; a later or concurrent
 * poll gets `saved: false` and the profile id the first saved, and never
 * overwrites edits made since.
 */
export const finalizeMcpOnboardingProfile = internalMutation({
  args: { jobId: v.id('aiJobs'), userId: v.id('users'), ...onboardingProfileArgs },
  handler: (ctx, { jobId, userId, ...profile }) =>
    mcpHandoff.finalizeMcpOnboardingProfile(ctx, { jobId, userId, profile }),
});

/**
 * Retention sweep for all terminal AI jobs. It clears system/user prompts 30
 * days after terminal state, finalized MCP context/result 30 days after client
 * finalization, and never-finalized MCP context/result 30 days after terminal
 * state. Durable feature records, MCP result pointers, status/error/model, and
 * timestamps remain. Legacy rows are classified through the same index in
 * bounded pages; processed rows leave the queried range, making the sweep
 * idempotent without repeatedly scanning large payloads.
 *
 * The historical export name remains stable for already-deployed cron and
 * scheduler references. Each transaction reads at most ten jobs and chains
 * until both legacy and due ranges are drained.
 */
export const cleanupFinalizedMcpContext = internalMutation({
  args: {},
  returns: v.number(),
  handler: async (ctx) => {
    const { scrubbed, more } = await sweepPayloadRetention(ctx, Date.now());
    if (more) await ctx.scheduler.runAfter(0, internal.aiJobs.cleanupFinalizedMcpContext, {});
    return scrubbed;
  },
});

/** Public query: client subscribes for real-time job updates */
export const getStatus = query({
  args: { jobId: v.id('aiJobs') },
  handler: async (ctx, { jobId }) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) return null;

    const job = await ctx.db.get(jobId);
    if (!job || job.userId !== userId) return null;
    return {
      status: job.status,
      result: job.result,
      modelUsed: job.modelUsed,
      error: job.error,
      type: job.type,
      salaryContext: job.salaryContext,
      resultId: job.resultId,
      createdAt: job.createdAt,
      completedAt: job.completedAt,
    };
  },
});

/** Public mutation: API route calls this to create a job and schedule processing (see `lib/aiJobs/create`). */
export const create = mutation({
  args: {
    bridgeSecret: v.optional(v.string()),
    type: v.string(),
    systemPrompt: v.string(),
    userMessage: v.string(),
    toolDefinition: v.string(),
    toolChoiceType: v.string(),
    toolChoiceName: v.optional(v.string()),
    model: v.string(),
    fallbackModel: v.optional(v.string()),
    maxTokens: v.number(),
    temperature: v.number(),
    imageStorageIds: v.optional(v.array(v.id('_storage'))),
    salaryContext: v.optional(salaryJobContextValidator),
    resumeContext: v.optional(resumeJobContextValidator),
    mcpContext: v.optional(v.string()),
    persistContext: v.optional(aiJobPersistContextValidator),
  },
  handler: async (ctx, args) => {
    requireBridgeSecret(args.bridgeSecret);
    return await createJob(ctx, args);
  },
});

/**
 * Public mutation: `enqueueAiJob` calls this when `create` threw for a request
 * whose images the route had already uploaded (a refusal rolls back
 * everything `create` wrote, so it cannot delete them itself). Deletes only
 * fresh uploads no job of the caller reads (see `lib/aiJobs/images`), so a
 * create that succeeded but whose response was lost keeps its images.
 */
export const discardUnusedImages = mutation({
  args: { bridgeSecret: v.optional(v.string()), storageIds: v.array(v.id('_storage')) },
  handler: async (ctx, { bridgeSecret, storageIds }): Promise<{ deleted: number }> => {
    requireBridgeSecret(bridgeSecret);
    const userId = await getAuthUserId(ctx);
    if (!userId) throw new Error('Not authenticated');
    if (storageIds.length > MAX_DISCARDED_IMAGES) throw new Error('Too many images to discard');
    return { deleted: await deleteUnusedImages(ctx, userId, storageIds) };
  },
});
