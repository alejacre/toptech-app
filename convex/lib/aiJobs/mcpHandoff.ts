import type { MutationCtx } from '../../_generated/server';
import type { Doc, Id } from '../../_generated/dataModel';
import type { ObjectType } from 'convex/values';
import { deleteOnboardingDraft, onboardingProfileArgs, writeOnboardingProfile } from '../onboardingProfile';
import { AI_JOB_INPUT_RETENTION_MS, MCP_PAYLOAD_RETENTION_MS, retentionTerminalAt } from './retention';

/**
 * The user MCP's hand-off of an asynchronous job to its durable record. Both
 * finalizers stamp the result id once; a second (concurrent or retried) poll
 * finds the stamp and changes nothing.
 */

/** The hand-off stamp both finalizers write: the result id and the payload cleanup schedule. */
async function markMcpJobFinalized(ctx: MutationCtx, job: Doc<'aiJobs'>, resultId: string | undefined) {
  const now = Date.now();
  const promptCleanupAt = retentionTerminalAt(job) + AI_JOB_INPUT_RETENTION_MS;
  const currentCleanupAt = job.payloadRetentionState === 'scheduled' ? job.payloadRetentionAt : undefined;
  const nextCleanupAt = Math.min(
    ...(job.systemPrompt || job.userMessage ? [promptCleanupAt] : []),
    ...(currentCleanupAt !== undefined ? [currentCleanupAt] : []),
    now + MCP_PAYLOAD_RETENTION_MS,
  );
  await ctx.db.patch(job._id, {
    mcpResultId: resultId,
    mcpFinalizedAt: now,
    payloadRetentionState: 'scheduled',
    payloadRetentionAt: nextCleanupAt,
  });
}

/** True only for the first finalizer of the caller's terminal MCP job. */
export async function finalizeMcpJob(
  ctx: MutationCtx,
  { jobId, userId, resultId }: { jobId: Id<'aiJobs'>; userId: Id<'users'>; resultId?: string },
): Promise<boolean> {
  const job = await ctx.db.get(jobId);
  if (
    !job ||
    job.userId !== userId ||
    !job.mcpContext ||
    (job.status !== 'completed' && job.status !== 'failed') ||
    (job.status === 'completed' && !resultId) ||
    (job.status === 'failed' && resultId !== undefined) ||
    job.mcpFinalizedAt
  ) {
    return false;
  }
  await markMcpJobFinalized(ctx, job, resultId);
  return true;
}

/**
 * Claim the completed onboardingProfile job, save the profile and clear the
 * wizard draft. null when the job is not the caller's completed MCP
 * onboarding profile job.
 */
export async function finalizeMcpOnboardingProfile(
  ctx: MutationCtx,
  {
    jobId,
    userId,
    profile,
  }: { jobId: Id<'aiJobs'>; userId: Id<'users'>; profile: ObjectType<typeof onboardingProfileArgs> },
): Promise<{ profileId: string | null; saved: boolean } | null> {
  const job = await ctx.db.get(jobId);
  if (
    !job ||
    job.userId !== userId ||
    !job.mcpContext ||
    job.type !== 'onboardingProfile' ||
    job.status !== 'completed'
  ) {
    return null;
  }
  if (job.mcpFinalizedAt) return { profileId: job.mcpResultId ?? null, saved: false };
  const profileId = await writeOnboardingProfile(ctx, userId, profile);
  await markMcpJobFinalized(ctx, job, profileId);
  await deleteOnboardingDraft(ctx, userId);
  return { profileId: profileId as string, saved: true };
}
