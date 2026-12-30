import type { MutationCtx, QueryCtx } from '../../_generated/server';
import type { Doc, Id } from '../../_generated/dataModel';
import type { FeatureKey } from '../../../src/lib/constants/plan-limits';
import { jobTypesBilling } from '../../../src/lib/constants/ai-job-types';

type Ctx = QueryCtx | MutationCtx;

const ACTIVE_STATUSES = ['pending', 'processing'] as const;

/** A retried identical request within this window gets the running job back. */
export const IDENTICAL_JOB_WINDOW_MS = 10 * 60 * 1000;

export function isActiveAiJob(job: Pick<Doc<'aiJobs'>, 'status'>): boolean {
  return job.status === 'pending' || job.status === 'processing';
}

/** Pending and processing jobs of one type, newest first, fully index-backed. */
async function activeJobsOfType(ctx: Ctx, userId: Id<'users'>, type: string): Promise<Doc<'aiJobs'>[]> {
  const [pending, processing] = await Promise.all(
    ACTIVE_STATUSES.map((status) =>
      // eslint-disable-next-line @convex-dev/no-collect-in-query -- bounded: admission caps a user's running jobs of a type (quota, failed-job cap, the 8-minute watchdog)
      ctx.db
        .query('aiJobs')
        .withIndex('by_user_type_status', (q) => q.eq('userId', userId).eq('type', type).eq('status', status))
        .collect(),
    ),
  );
  return [...pending, ...processing].sort((a, b) => b.createdAt - a.createdAt);
}

/**
 * Latest pending/processing job of a type for a user. `jobApplicationId`
 * narrows it to a job created for that application (Job Fit runs one analysis
 * per application). Few jobs of one type are active at once: the watchdog
 * fails stuck ones.
 */
export async function findLatestActiveJob(
  ctx: Ctx,
  userId: Id<'users'>,
  type: string,
  jobApplicationId?: Id<'jobApplications'>,
): Promise<Doc<'aiJobs'> | null> {
  const active = await activeJobsOfType(ctx, userId, type);
  if (!jobApplicationId) return active[0] ?? null;
  return (
    active.find(
      (job) =>
        job.persistContext !== undefined &&
        'jobApplicationId' in job.persistContext &&
        job.persistContext.jobApplicationId === jobApplicationId,
    ) ?? null
  );
}

/** The request fields that make two job requests the same request. */
export interface JobRequest {
  type: string;
  systemPrompt: string;
  userMessage: string;
  salaryContext?: unknown;
  resumeContext?: unknown;
  persistContext?: unknown;
  /** Stored images the model reads (a scanned CV, screenshots); their text is a placeholder. */
  imageStorageIds?: Id<'_storage'>[];
}

/** Deep equality that ignores key order and absent fields (a stored document need not keep the request's order). */
function sameValue(left: unknown, right: unknown): boolean {
  if (left === right) return true;
  if (left == null || right == null) return left == null && right == null;
  if (typeof left !== 'object' || typeof right !== 'object') return false;
  if (Array.isArray(left) !== Array.isArray(right)) return false;
  const present = (value: object) => Object.entries(value).filter(([, item]) => item !== undefined);
  const leftEntries = present(left);
  const rightValues = new Map(present(right));
  return (
    leftEntries.length === rightValues.size &&
    leftEntries.every(([key, item]) => rightValues.has(key) && sameValue(item, rightValues.get(key)))
  );
}

/**
 * Whether two jobs read the same images, in the same order. Each upload gets a
 * new storage id, so a re-upload of the same file is compared by the content
 * hash Convex recorded for it; a blob that no longer exists matches nothing.
 */
async function sameImages(
  ctx: Ctx,
  left: Id<'_storage'>[] | undefined,
  right: Id<'_storage'>[] | undefined,
): Promise<boolean> {
  const leftIds = left ?? [];
  const rightIds = right ?? [];
  if (leftIds.length !== rightIds.length) return false;
  for (const [index, leftId] of leftIds.entries()) {
    const rightId = rightIds[index];
    if (leftId === rightId) continue;
    const [leftFile, rightFile] = await Promise.all([ctx.db.system.get(leftId), ctx.db.system.get(rightId)]);
    if (!leftFile || !rightFile || leftFile.sha256 !== rightFile.sha256 || leftFile.size !== rightFile.size) {
      return false;
    }
  }
  return true;
}

/**
 * The user's running job for the identical request (double clicks, a retry
 * after a gateway timeout), so `create` returns it instead of starting a
 * duplicate. A request with edited inputs is a new request, and so is one with
 * other images: a scanned CV or a screenshot request carries the same
 * placeholder text for every upload.
 */
export async function findIdenticalActiveJob(
  ctx: Ctx,
  userId: Id<'users'>,
  request: JobRequest,
  now: number,
): Promise<Doc<'aiJobs'> | null> {
  const active = await activeJobsOfType(ctx, userId, request.type);
  for (const job of active) {
    const sameRequest =
      now - job.createdAt < IDENTICAL_JOB_WINDOW_MS &&
      job.userMessage === request.userMessage &&
      job.systemPrompt === request.systemPrompt &&
      sameValue(job.salaryContext, request.salaryContext) &&
      sameValue(job.resumeContext, request.resumeContext) &&
      sameValue(job.persistContext, request.persistContext);
    if (sameRequest && (await sameImages(ctx, job.imageStorageIds, request.imageStorageIds))) return job;
  }
  return null;
}

/** Running jobs of a type that will be charged: a prepaid rewrite never is, so it holds no slot. */
export async function countActiveJobs(ctx: Ctx, userId: Id<'users'>, type: string): Promise<number> {
  const active = await activeJobsOfType(ctx, userId, type);
  return active.filter((job) => !job.resumeContext?.prepaidByJobId).length;
}

/**
 * Pending/processing jobs that will bill `feature` once they complete. The MCP
 * quota reservation counts them too, so a synchronous MCP run and a web job
 * started at the last slot cannot both be admitted.
 */
async function countActiveFeatureJobs(ctx: Ctx, userId: Id<'users'>, feature: FeatureKey): Promise<number> {
  const counts = await Promise.all(jobTypesBilling(feature).map((type) => countActiveJobs(ctx, userId, type)));
  return counts.reduce((sum, count) => sum + count, 0);
}

/** Unexpired MCP quota reservations for `feature` (see aiUsageReservations). */
async function countActiveReservations(
  ctx: Ctx,
  userId: Id<'users'>,
  feature: FeatureKey,
  now: number,
): Promise<number> {
  // One user's reservations of one feature: at most its plan limit, each living two minutes.
  // eslint-disable-next-line @convex-dev/no-collect-in-query
  const reservations = await ctx.db
    .query('aiUsageReservations')
    .withIndex('by_user_feature', (q) => q.eq('userId', userId).eq('feature', feature))
    // eslint-disable-next-line @convex-dev/no-filter-in-query
    .filter((q) => q.gt(q.field('expiresAt'), now))
    .collect();
  return reservations.length;
}

/** Everything already running that bills `feature`: jobs plus MCP reservations. */
export async function countInFlightUses(
  ctx: Ctx,
  userId: Id<'users'>,
  feature: FeatureKey,
  now: number,
): Promise<number> {
  const [jobs, reservations] = await Promise.all([
    countActiveFeatureJobs(ctx, userId, feature),
    countActiveReservations(ctx, userId, feature, now),
  ]);
  return jobs + reservations;
}
