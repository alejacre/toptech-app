import type { MutationCtx } from '../../_generated/server';
import type { Doc, Id } from '../../_generated/dataModel';
import { AI_JOB_ERRORS } from '../../../src/lib/constants/ai-job-errors';
import { recordAiSpend, type AiUsageTotals } from '../aiSpend';
import { persistAiJobResult } from '../aiJobPersistence';
import { applyFreePreviewToJobResult } from '../freePreview';
import { isActiveAiJob } from './activeJobs';
import { billDeliveredAssist } from './resumeBilling';
import { terminalRetentionPatch } from './retention';
import { STUCK_JOB_TIMEOUT_MS } from './budget';

/** Stuck jobs failed per status per watchdog run. */
const STUCK_JOB_BATCH = 200;

/** Start a pending job. False when it is no longer pending (the watchdog failed it, or another run took it). */
export async function startJob(ctx: MutationCtx, jobId: Id<'aiJobs'>): Promise<boolean> {
  const job = await ctx.db.get(jobId);
  if (job?.status !== 'pending') return false;
  await ctx.db.patch(jobId, { status: 'processing', payloadRetentionState: 'active', payloadRetentionAt: undefined });
  return true;
}

/**
 * A job is still writable (can transition to a terminal state) only while it is
 * pending or processing. Once completed/failed it must never be overwritten  -
 * this is the single chokepoint guarding against the watchdog (failStuckJobs)
 * and a late-finishing processJob racing on the same row. Any new terminal
 * writer must route its write through this guard.
 */
async function patchIfWritable(
  ctx: MutationCtx,
  jobId: Id<'aiJobs'>,
  patch: Partial<Doc<'aiJobs'>>,
): Promise<Doc<'aiJobs'> | null> {
  const job = await ctx.db.get(jobId);
  if (!job || !isActiveAiJob(job)) return null;
  await ctx.db.patch(jobId, patch);
  return job;
}

/**
 * The job's billed usage, stored on the row and added to the daily ledger,
 * exactly once per job. The first terminal write (`job` non-null) records it.
 * A late writer that lost the race to the watchdog (`failStuckJobs`, which
 * never sees the provider call and so stores no usage) still records what the
 * call cost, without touching the job's status or result; a row that already
 * carries usage is never counted again.
 */
async function recordJobUsage(
  ctx: MutationCtx,
  jobId: Id<'aiJobs'>,
  job: Doc<'aiJobs'> | null,
  usage: AiUsageTotals | undefined,
  now: number,
): Promise<void> {
  if (!usage) return;
  const target = job ?? (await ctx.db.get(jobId));
  if (!target || target.costUsd !== undefined) return;
  await ctx.db.patch(target._id, usage);
  await recordAiSpend(ctx, target.userId, usage, now);
}

export async function completeJob(
  ctx: MutationCtx,
  {
    jobId,
    result: fullResult,
    modelUsed,
    usage,
  }: { jobId: Id<'aiJobs'>; result: unknown; modelUsed: string; usage?: AiUsageTotals },
): Promise<void> {
  const now = Date.now();
  const current = await ctx.db.get(jobId);
  const result = current ? applyFreePreviewToJobResult(current, fullResult) : fullResult;
  const job = await patchIfWritable(ctx, jobId, {
    status: 'completed',
    result,
    modelUsed,
    persistContext: undefined,
    ...terminalRetentionPatch(now),
  });
  await recordJobUsage(ctx, jobId, job, usage, now);
  if (!job) return;
  // The feature row is inserted in this same transaction, from this job's own
  // result, so a completed job always has its row and spends its slot even
  // when no browser is left to save it. An insert failure rolls the
  // completion back and processJob records the job as failed instead.
  if (job.persistContext) {
    let resultId: string;
    try {
      resultId = await persistAiJobResult(
        ctx,
        { ...job, persistContext: job.persistContext },
        result as Record<string, unknown>,
        modelUsed,
      );
    } catch (error) {
      // processJob stores this message as the job's errorDetail, which must stay
      // log-safe: a validator error quotes the offending value, so keep only
      // the field path.
      const path = error instanceof Error ? /Path: (\S+)/.exec(error.message)?.[1] : undefined;
      throw new Error(`Feature row insert failed for ${job.type}${path ? ` at ${path}` : ''}`);
    }
    await ctx.db.patch(jobId, { resultId });
  }
  await billDeliveredAssist(ctx, job, now);
}

/**
 * Mark a job failed, but only if it has not already reached a terminal state,
 * so a late failure cannot clobber a result the watchdog or a prior write
 * already settled.
 */
export async function failJob(
  ctx: MutationCtx,
  {
    jobId,
    error,
    errorDetail,
    usage,
  }: { jobId: Id<'aiJobs'>; error: string; errorDetail?: string; usage?: AiUsageTotals },
): Promise<void> {
  const now = Date.now();
  const job = await patchIfWritable(ctx, jobId, {
    status: 'failed',
    error,
    ...(errorDetail !== undefined && { errorDetail }),
    persistContext: undefined,
    ...terminalRetentionPatch(now),
  });
  await recordJobUsage(ctx, jobId, job, usage, now);
}

/**
 * Watchdog: fail jobs stuck in pending/processing past STUCK_JOB_TIMEOUT_MS,
 * so a hard-killed action (timeout/OOM/deploy) can never leave a job spinning
 * the client's loading state forever.
 */
export async function failStuckJobs(ctx: MutationCtx): Promise<{ failedJobs: number }> {
  const now = Date.now();
  const cutoff = now - STUCK_JOB_TIMEOUT_MS;
  let failed = 0;

  for (const status of ['pending', 'processing'] as const) {
    // Only jobs already past the timeout are read; a backlog larger than
    // the batch drains on the next run (the cron fires every 2 minutes).
    const stuck = await ctx.db
      .query('aiJobs')
      .withIndex('by_status_created', (q) => q.eq('status', status).lt('createdAt', cutoff))
      .take(STUCK_JOB_BATCH);

    for (const job of stuck) {
      await ctx.db.patch(job._id, {
        status: 'failed',
        error: AI_JOB_ERRORS.timeout,
        persistContext: undefined,
        ...terminalRetentionPatch(now),
      });
      failed++;
    }
  }

  return { failedJobs: failed };
}
