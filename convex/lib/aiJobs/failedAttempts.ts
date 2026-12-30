import { ConvexError } from 'convex/values';
import type { MutationCtx, QueryCtx } from '../../_generated/server';
import type { Id } from '../../_generated/dataModel';
import { AI_JOB_ERRORS, AI_REFUSALS } from '../../../src/lib/constants/ai-job-errors';
import { consumeUserWindow } from '../userWindowCounter';
import { openWindowCount } from '../rateLimit';

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * Failed and timed-out jobs a user may accumulate in a rolling 24 hours before
 * new jobs are refused. A failure spends real tokens (up to three
 * calls with the retries) but no quota slot, so without this an input crafted to
 * always fail could run free. Ten is far above an honest user's day.
 * Kill-switch failures cost nothing and
 * are not counted. Applies to every account, admins included.
 */
export const MAX_FAILED_AI_JOBS_PER_DAY = 10;

/**
 * A failed synchronous user-MCP call has no job row, so it is counted on the
 * per-user window counter (`ipRateLimits`, cleaned by the existing cron).
 */
const SYNC_FAILURE_ENDPOINT = 'ai:sync-failed';

async function countFailedAttempts(ctx: QueryCtx | MutationCtx, userId: Id<'users'>, now: number): Promise<number> {
  const [failed, syncFailures] = await Promise.all([
    // eslint-disable-next-line @convex-dev/no-collect-in-query -- bounded: new jobs stop at MAX_FAILED_AI_JOBS_PER_DAY failures a day
    ctx.db
      .query('aiJobs')
      .withIndex('by_user_status_created', (q) =>
        q
          .eq('userId', userId)
          .eq('status', 'failed')
          .gte('createdAt', now - DAY_MS),
      )
      .collect(),
    ctx.db
      .query('ipRateLimits')
      .withIndex('by_ip_endpoint', (q) => q.eq('ip', userId as string).eq('endpoint', SYNC_FAILURE_ENDPOINT))
      .first(),
  ]);
  const jobFailures = failed.filter((job) => job.error !== AI_JOB_ERRORS.aiDisabled).length;
  const recentSyncFailures = openWindowCount(syncFailures, DAY_MS, now);
  return jobFailures + recentSyncFailures;
}

export async function assertUnderFailedJobCap(
  ctx: QueryCtx | MutationCtx,
  userId: Id<'users'>,
  now: number,
): Promise<void> {
  if ((await countFailedAttempts(ctx, userId, now)) >= MAX_FAILED_AI_JOBS_PER_DAY) {
    // A ConvexError so the code survives to production clients, which translate it.
    throw new ConvexError(AI_REFUSALS.failedJobCap);
  }
}

/** Count one failed sync MCP call toward the cap. */
export async function recordSyncFailure(ctx: MutationCtx, userId: Id<'users'>): Promise<void> {
  await consumeUserWindow(ctx, {
    key: userId,
    endpoint: SYNC_FAILURE_ENDPOINT,
    amount: 1,
    limit: Number.MAX_SAFE_INTEGER,
    windowMs: DAY_MS,
  });
}
