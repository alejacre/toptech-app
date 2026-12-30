import type { MutationCtx } from '../../_generated/server';
import type { Doc } from '../../_generated/dataModel';
import { isActiveAiJob } from './activeJobs';

const DAY_MS = 24 * 60 * 60 * 1000;
export const AI_JOB_INPUT_RETENTION_MS = 30 * DAY_MS;
export const MCP_PAYLOAD_RETENTION_MS = 30 * DAY_MS;
// Legacy failed rows predate terminal timestamps. Jobs could run for at most
// eight minutes, so a full-day grace after creation is a conservative fallback.
const LEGACY_TERMINAL_TIMESTAMP_GRACE_MS = DAY_MS;
// aiJobs can approach Convex's document limit; ten rows keep each transaction's
// payload reads bounded well below the 16 MiB transaction limit.
export const AI_JOB_RETENTION_BATCH_SIZE = 10;
const SCRUBBED_AI_JOB_TEXT = '';

/** The retention fields every terminal write (completed or failed) stamps. */
export function terminalRetentionPatch(now: number): Pick<Doc<'aiJobs'>, 'completedAt' | 'payloadRetentionState'> & {
  payloadRetentionAt: number;
} {
  return {
    completedAt: now,
    payloadRetentionState: 'scheduled',
    payloadRetentionAt: now + AI_JOB_INPUT_RETENTION_MS,
  };
}

/**
 * Returns the exact terminal time for current jobs. Historical failed rows did
 * not record one, so their creation time plus a full-day grace is the safest
 * bounded approximation; the watchdog made their real lifetime at most eight
 * minutes.
 */
export function retentionTerminalAt(job: Doc<'aiJobs'>): number {
  return job.completedAt ?? job.createdAt + LEGACY_TERMINAL_TIMESTAMP_GRACE_MS;
}

function earlierTimestamp(left: number | undefined, right: number | undefined): number | undefined {
  if (left === undefined) return right;
  if (right === undefined) return left;
  return Math.min(left, right);
}

function hasDuplicatedMcpPayload(job: Doc<'aiJobs'>): boolean {
  return (
    job.mcpContext !== undefined ||
    job.mcpFinalizedAt !== undefined ||
    (job.mcpResultId !== undefined && job.result !== undefined)
  );
}

/** Scrub what is due on one job and schedule its next cleanup; true when something was scrubbed. */
export async function applyPayloadRetention(ctx: MutationCtx, job: Doc<'aiJobs'>, now: number): Promise<boolean> {
  if (isActiveAiJob(job)) {
    if (job.payloadRetentionState !== 'active' || job.payloadRetentionAt !== undefined) {
      await ctx.db.patch(job._id, { payloadRetentionState: 'active', payloadRetentionAt: undefined });
    }
    return false;
  }

  const terminalAt = retentionTerminalAt(job);
  const inputExpiresAt = terminalAt + AI_JOB_INPUT_RETENTION_MS;
  const inputExpired = inputExpiresAt < now;
  const hasMcpPayload = hasDuplicatedMcpPayload(job);
  const mcpPayloadExpiresAt = hasMcpPayload ? (job.mcpFinalizedAt ?? terminalAt) + MCP_PAYLOAD_RETENTION_MS : undefined;
  const mcpPayloadExpired = mcpPayloadExpiresAt !== undefined && mcpPayloadExpiresAt < now;
  const patch: Partial<Doc<'aiJobs'>> = {};
  let scrubbed = false;

  if (inputExpired) {
    scrubbed ||= job.systemPrompt !== SCRUBBED_AI_JOB_TEXT || job.userMessage !== SCRUBBED_AI_JOB_TEXT;
    patch.systemPrompt = SCRUBBED_AI_JOB_TEXT;
    patch.userMessage = SCRUBBED_AI_JOB_TEXT;
  }

  if (mcpPayloadExpired) {
    scrubbed ||= job.mcpContext !== undefined || job.result !== undefined || job.mcpFinalizedAt !== undefined;
    patch.mcpContext = undefined;
    patch.result = undefined;
    patch.mcpFinalizedAt = undefined;
  }

  const nextInputCleanupAt = inputExpired ? undefined : inputExpiresAt;
  const nextMcpCleanupAt = mcpPayloadExpired ? undefined : mcpPayloadExpiresAt;
  const nextCleanupAt = earlierTimestamp(nextInputCleanupAt, nextMcpCleanupAt);
  if (nextCleanupAt === undefined) {
    patch.payloadRetentionState = 'complete';
    patch.payloadRetentionAt = undefined;
  } else {
    patch.payloadRetentionState = 'scheduled';
    patch.payloadRetentionAt = nextCleanupAt;
  }

  await ctx.db.patch(job._id, patch);
  return scrubbed;
}

/**
 * One page of the retention sweep (see `aiJobs.cleanupFinalizedMcpContext`):
 * legacy rows first, then due ones. Returns how many were scrubbed and whether
 * a full page was read, so the caller chains the next one.
 */
export async function sweepPayloadRetention(
  ctx: MutationCtx,
  now: number,
): Promise<{ scrubbed: number; more: boolean }> {
  const legacy = await ctx.db
    .query('aiJobs')
    .withIndex('by_payloadRetentionState_retentionAt', (q) => q.eq('payloadRetentionState', undefined))
    .take(AI_JOB_RETENTION_BATCH_SIZE);
  let scrubbed = 0;
  for (const job of legacy) {
    if (await applyPayloadRetention(ctx, job, now)) scrubbed++;
  }

  const remainingCapacity = AI_JOB_RETENTION_BATCH_SIZE - legacy.length;
  const due =
    remainingCapacity > 0
      ? await ctx.db
          .query('aiJobs')
          .withIndex('by_payloadRetentionState_retentionAt', (q) =>
            q.eq('payloadRetentionState', 'scheduled').lt('payloadRetentionAt', now),
          )
          .take(remainingCapacity)
      : [];
  for (const job of due) {
    if (await applyPayloadRetention(ctx, job, now)) scrubbed++;
  }

  return { scrubbed, more: legacy.length === AI_JOB_RETENTION_BATCH_SIZE || due.length === remainingCapacity };
}
