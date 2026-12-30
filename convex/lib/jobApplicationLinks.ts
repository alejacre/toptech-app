import type { PaginationResult } from 'convex/server';
import type { Id, TableNames } from '../_generated/dataModel';
import type { MutationCtx } from '../_generated/server';
import { internal } from '../_generated/api';
import { getOwned } from './ownership';
import { batchSizeOf, factsOf, TABLES, type JobLinkedTable, type PrepTable } from './tables';

/**
 * What points at a job application and what happens to it when the
 * application is deleted. Every table `lib/tables.ts` marks with a
 * `jobApplicationLink` needs a `CASCADE` entry (the `satisfies` below fails
 * the type check until it has one). Only the deleting user's rows are touched.
 *
 * Results that can stand alone (tool runs, voice sessions, daily picks) keep
 * their row and lose the link. Job Fit results keep both (see their entry).
 * The application's own text (`jobApplicationDetails`) goes with it.
 */

type JobId = Id<'jobApplications'>;
type UserId = Id<'users'>;

interface LinkedRow {
  _id: Id<JobLinkedTable>;
  userId: UserId;
  jobApplicationId?: JobId;
}

/** An index range that holds every row linking to the application: read one batch, or one page of the continuation. */
interface Candidates {
  take(n: number): Promise<LinkedRow[]>;
  paginate(opts: { cursor: string | null; numItems: number }): Promise<PaginationResult<LinkedRow>>;
}

interface UnlinkRule {
  onDelete: 'unlink';
  candidates(ctx: MutationCtx, userId: UserId, jobId: JobId): Candidates;
}
interface KeepRule {
  onDelete: 'keep';
}
/** Rows that are part of the application (one per application): deleted with it, in the same transaction. */
interface DeleteRule {
  onDelete: 'delete';
  candidates(ctx: MutationCtx, userId: UserId, jobId: JobId): Candidates;
}
type CascadeRule = UnlinkRule | KeepRule | DeleteRule;

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- the index builder type differs per table
const byJobApp = (jobId: JobId) => (q: any) => q.eq('jobApplicationId', jobId);

function prepRule(table: PrepTable): UnlinkRule {
  return {
    onDelete: 'unlink',
    candidates: (ctx, _userId, jobId) => ctx.db.query(table).withIndex('by_jobApp', byJobApp(jobId)) as never,
  };
}

/**
 * Tables with only a by-user index list the user's rows, filtered in memory;
 * they get a `by_jobApp` index once the schema freeze (PR B2) lifts.
 */
export const CASCADE = {
  cvRoasts: prepRule('cvRoasts'),
  salaryAnalyses: prepRule('salaryAnalyses'),
  coverLetters: prepRule('coverLetters'),
  generatedResumes: prepRule('generatedResumes'),
  resumeDocuments: prepRule('resumeDocuments'),
  mockInterviews: prepRule('mockInterviews'),
  // The link is required, so it can only go with a schema change; until then the
  // rows stay as they are, and keep counting against the Job Fit quota.
  jobFitResults: { onDelete: 'keep' as const },
  voiceInterviewSessions: {
    onDelete: 'unlink' as const,
    candidates: (ctx, userId) =>
      ctx.db.query('voiceInterviewSessions').withIndex('by_user_created', (q) => q.eq('userId', userId)) as never,
  },
  // Only an approved pick carries the application it created.
  dailyOfferPicks: {
    onDelete: 'unlink' as const,
    candidates: (ctx, userId) =>
      ctx.db
        .query('dailyOfferPicks')
        .withIndex('by_user_status_decided', (q) => q.eq('userId', userId).eq('status', 'approved')) as never,
  },
  lauraCheckIns: {
    onDelete: 'unlink' as const,
    candidates: (ctx, userId) =>
      ctx.db.query('lauraCheckIns').withIndex('by_user', (q) => q.eq('userId', userId)) as never,
  },
  jobApplicationDetails: {
    onDelete: 'delete' as const,
    candidates: (ctx, userId, jobId) =>
      ctx.db
        .query('jobApplicationDetails')
        .withIndex('by_jobApplicationId_userId', (q) => q.eq('jobApplicationId', jobId).eq('userId', userId)) as never,
  },
} satisfies Record<JobLinkedTable, CascadeRule>;

/** Every table whose rows may link to an application, read from the registry. */
export const JOB_LINKED_TABLES = (Object.keys(TABLES) as TableNames[]).filter(
  (table) => factsOf(table).jobApplicationLink !== undefined,
) as JobLinkedTable[];

/** Tables whose links the cascade (and the dangling-link repair) clears. */
export type UnlinkTable = {
  [T in JobLinkedTable]: (typeof CASCADE)[T]['onDelete'] extends 'unlink' ? T : never;
}[JobLinkedTable];
export const UNLINK_TABLES = JOB_LINKED_TABLES.filter((table) => CASCADE[table].onDelete === 'unlink') as UnlinkTable[];

/** Tables whose rows the cascade deletes with the application. */
type DeleteTable = {
  [T in JobLinkedTable]: (typeof CASCADE)[T]['onDelete'] extends 'delete' ? T : never;
}[JobLinkedTable];
export const DELETE_TABLES = JOB_LINKED_TABLES.filter((table) => CASCADE[table].onDelete === 'delete') as DeleteTable[];

/** One application has at most one row in a delete table; a few spare slots tolerate a duplicate. */
const DELETE_BATCH = 10;

function unlinkRule(table: UnlinkTable): UnlinkRule {
  return CASCADE[table] as UnlinkRule;
}

const FALLBACK_BATCH = 200;

async function unlink(ctx: MutationCtx, rows: LinkedRow[], userId: UserId, jobId: JobId) {
  for (const row of rows) {
    if (row.userId === userId && row.jobApplicationId === jobId) {
      await ctx.db.patch(row._id, { jobApplicationId: undefined } as never);
    }
  }
}

/**
 * Delete the application's own rows (`DELETE_TABLES`), then unlink every row
 * of `userId` that links to the application being deleted, one bounded batch
 * per table. A table with more candidates than one batch
 * continues in `jobApplications.unlinkDeletedApplicationPage`, which only
 * touches rows that still point at the deleted id.
 */
export async function cascadeJobApplicationDelete(ctx: MutationCtx, userId: UserId, jobId: JobId): Promise<void> {
  for (const table of DELETE_TABLES) {
    const rows = await (CASCADE[table] as DeleteRule).candidates(ctx, userId, jobId).take(DELETE_BATCH);
    for (const row of rows) {
      if (row.userId === userId && row.jobApplicationId === jobId) await ctx.db.delete(row._id);
    }
  }
  for (const table of UNLINK_TABLES) {
    const batch = batchSizeOf(table, FALLBACK_BATCH);
    const rows = await unlinkRule(table)
      .candidates(ctx, userId, jobId)
      .take(batch + 1);
    await unlink(ctx, rows.slice(0, batch), userId, jobId);
    if (rows.length > batch) {
      await ctx.scheduler.runAfter(0, internal.jobApplications.unlinkDeletedApplicationPage, {
        table,
        userId,
        jobApplicationId: jobId,
      });
    }
  }
}

/** One page of a table's cascade continuation; the cursor of the next page, or null when done. */
export async function cascadeJobApplicationDeletePage(
  ctx: MutationCtx,
  table: UnlinkTable,
  userId: UserId,
  jobId: JobId,
  cursor: string | null,
): Promise<string | null> {
  const page = await unlinkRule(table)
    .candidates(ctx, userId, jobId)
    .paginate({ cursor, numItems: batchSizeOf(table, FALLBACK_BATCH) });
  await unlink(ctx, page.page, userId, jobId);
  return page.isDone ? null : page.continueCursor;
}

/**
 * The application a result being saved links to, when it still exists and is
 * the user's; undefined when the link was absent or the application is gone.
 */
export async function liveJobApplicationLink(
  ctx: Pick<MutationCtx, 'db'>,
  userId: UserId,
  jobId: JobId | undefined,
): Promise<JobId | undefined> {
  return (await getOwned(ctx, 'jobApplications', jobId, userId))?._id;
}
