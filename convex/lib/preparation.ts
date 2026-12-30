import type { Doc, Id } from '../_generated/dataModel';
import type { MutationCtx, QueryCtx } from '../_generated/server';
import { PREP_TABLES, prepStepOf, type PrepStep } from './tables';

export { PREP_TABLES, type PrepTable } from './tables';

/**
 * An application's prep checklist: one step per tool, ticked by any row of a
 * prep table (`lib/tables.ts`) linked to the application. Either the legacy
 * one-shot resume or a "Mi CV" document ticks the resume step.
 */
export type JobPrepSteps = Record<PrepStep, boolean>;

export const PREP_STEPS: readonly PrepStep[] = ['cvRoast', 'coverLetter', 'salary', 'mockInterview', 'resume'];

type PrepCtx = Pick<QueryCtx | MutationCtx, 'db'>;

export interface PrepIndex {
  stepsOf(jobId: Id<'jobApplications'>): JobPrepSteps;
  isFullyPrepared(jobId: Id<'jobApplications'>): boolean;
}

/**
 * The user's linked job ids per step. One index scan per prep table, so the
 * cost tracks the user's own rows rather than jobs x tables (it runs inside
 * every feature save through `achievements.checkAndAward`).
 */
export async function loadPrepIndex(ctx: PrepCtx, userId: Id<'users'>): Promise<PrepIndex> {
  const linked = new Map<PrepStep, Set<string>>(PREP_STEPS.map((step) => [step, new Set()]));
  await Promise.all(
    PREP_TABLES.map(async (table) => {
      const rows = await ctx.db
        .query(table)
        .withIndex('by_user', (q) => q.eq('userId', userId))
        .collect();
      const ids = linked.get(prepStepOf(table));
      for (const row of rows) if (row.jobApplicationId) ids?.add(row.jobApplicationId);
    }),
  );
  const stepsOf = (jobId: Id<'jobApplications'>) =>
    Object.fromEntries(PREP_STEPS.map((step) => [step, linked.get(step)?.has(jobId) ?? false])) as JobPrepSteps;
  return {
    stepsOf,
    isFullyPrepared: (jobId) => PREP_STEPS.every((step) => linked.get(step)?.has(jobId)),
  };
}

/** One application's prep checklist: one indexed read per prep table, only the user's own rows. */
export async function loadPrepStepsForJob(
  ctx: PrepCtx,
  userId: Id<'users'>,
  jobId: Id<'jobApplications'>,
): Promise<JobPrepSteps> {
  const steps = Object.fromEntries(PREP_STEPS.map((step) => [step, false])) as JobPrepSteps;
  await Promise.all(
    PREP_TABLES.map(async (table) => {
      const row = await ctx.db
        .query(table)
        // eslint-disable-next-line @typescript-eslint/no-explicit-any -- the index builder type differs per table
        .withIndex('by_jobApp', (q: any) => q.eq('jobApplicationId', jobId))
        .first();
      // Every writer checks the application is the user's, so a linked row is theirs; the check keeps it so.
      if (row?.userId === userId) steps[prepStepOf(table)] = true;
    }),
  );
  return steps;
}

/**
 * Up to this many applications, `loadPrepStepsByJob` probes each one through
 * `by_jobApp` instead of scanning the user's prep rows (docs/decisions/0018).
 * The home, the assistant and the job-search planners read 50 at most.
 */
export const PREP_PROBE_MAX_JOBS = 50;

/**
 * Per-job prep checklist for many jobs at once. For the applications on
 * screen (at most PREP_PROBE_MAX_JOBS) each table is probed per application
 * with `by_jobApp(...).first()`: at most one row per application and table is
 * read, and only rows linked to them make the caller re-run. Longer lists
 * fall back to one `by_user` scan per prep table (`loadPrepIndex`).
 */
export async function loadPrepStepsByJob(
  ctx: PrepCtx,
  userId: Id<'users'>,
  jobs: Doc<'jobApplications'>[],
): Promise<Map<Id<'jobApplications'>, JobPrepSteps>> {
  if (jobs.length <= PREP_PROBE_MAX_JOBS) {
    const steps = await Promise.all(jobs.map((job) => loadPrepStepsForJob(ctx, userId, job._id)));
    return new Map(jobs.map((job, index) => [job._id, steps[index]]));
  }
  const index = await loadPrepIndex(ctx, userId);
  return new Map(jobs.map((job) => [job._id, index.stepsOf(job._id)]));
}

/** How many of the user's applications have every prep step ticked. */
export async function countFullyPreparedJobs(
  ctx: PrepCtx,
  userId: Id<'users'>,
  jobs: Doc<'jobApplications'>[],
): Promise<number> {
  if (jobs.length === 0) return 0;
  const index = await loadPrepIndex(ctx, userId);
  return jobs.filter((job) => index.isFullyPrepared(job._id)).length;
}

/** Whether the user has a row for every prep step, linked to an application or not. */
export async function hasRunEveryPrepTool(ctx: PrepCtx, userId: Id<'users'>): Promise<boolean> {
  const used = await Promise.all(
    PREP_TABLES.map(async (table) => {
      const row = await ctx.db
        .query(table)
        .withIndex('by_user', (q) => q.eq('userId', userId))
        .first();
      return row ? prepStepOf(table) : null;
    }),
  );
  return PREP_STEPS.every((step) => used.includes(step));
}
