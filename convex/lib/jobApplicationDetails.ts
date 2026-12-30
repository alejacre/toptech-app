import type { Doc } from '../_generated/dataModel';
import type { MutationCtx, QueryCtx } from '../_generated/server';
import { readSetting } from './settingsRegistry';

/**
 * The large free text of a job application (job description up to 20k
 * characters, notes up to 10k) lives in `jobApplicationDetails`, one row per
 * application, so the queries that list, count or plan over applications read
 * small documents (docs/decisions/0016-job-application-details.md).
 *
 * Expand phase: the write path (`lib/jobApplicationWrite.ts`) writes the text
 * to the details row and, while the setting
 * `jobApplications.stopWritingLegacyDetailFields` is off (the default), to the
 * legacy `jobApplications` fields too. Readers take the details row when it
 * exists and fall back to the legacy fields otherwise, so rows written before
 * the backfill keep working.
 */

type Job = Doc<'jobApplications'>;
type Details = Doc<'jobApplicationDetails'>;
type Ctx = Pick<QueryCtx | MutationCtx, 'db'>;

export const JOB_APPLICATION_DETAIL_FIELDS = ['jobDescription', 'notes'] as const;
export type JobApplicationDetailField = (typeof JOB_APPLICATION_DETAIL_FIELDS)[number];
export type JobApplicationText = Partial<Record<JobApplicationDetailField, string>>;

/** The setting that stops the dual write (`lib/settingsRegistry.ts`). */
export const STOP_WRITING_LEGACY_DETAIL_FIELDS = 'jobApplications.stopWritingLegacyDetailFields' as const;

export function stopsWritingLegacyDetailFields(ctx: Ctx): Promise<boolean> {
  return readSetting(ctx, STOP_WRITING_LEGACY_DETAIL_FIELDS);
}

/** The text fields of a row, unset ones left out. */
export function textOf(row: Partial<Record<JobApplicationDetailField, string | undefined>>): JobApplicationText {
  const text: JobApplicationText = {};
  for (const field of JOB_APPLICATION_DETAIL_FIELDS) {
    const value = row[field];
    if (value !== undefined) text[field] = value;
  }
  return text;
}

export function hasText(text: JobApplicationText): boolean {
  return JOB_APPLICATION_DETAIL_FIELDS.some((field) => text[field] !== undefined);
}

/** Whether a change names a text field (a value, or `undefined` to clear it). */
export function touchesText(fields: object): boolean {
  return JOB_APPLICATION_DETAIL_FIELDS.some((field) => Object.prototype.hasOwnProperty.call(fields, field));
}

/** `true` when the application has a job description; rows from before the flag existed read their legacy text. */
export function hasJobDescription(job: Pick<Job, 'hasJobDescription' | 'jobDescription'>): boolean {
  return job.hasJobDescription ?? Boolean(job.jobDescription?.trim());
}

/**
 * The details row of `job`, owned by the same account; null when it has none.
 * Every reader and writer goes through it, and the index range includes the
 * owner, so a foreign row linked to the id by mistake is never read, patched
 * or treated as the application's text.
 */
export function loadDetailsRow(ctx: Ctx, job: Pick<Job, '_id' | 'userId'>): Promise<Details | null> {
  return ctx.db
    .query('jobApplicationDetails')
    .withIndex('by_jobApplicationId_userId', (q) => q.eq('jobApplicationId', job._id).eq('userId', job.userId))
    .first();
}

/** The text of `job`: its details row when there is one, else the legacy fields. */
export async function readJobApplicationText(ctx: Ctx, job: Job): Promise<JobApplicationText> {
  const details = await loadDetailsRow(ctx, job);
  return details ? textOf(details) : textOf(job);
}

/** `job` with its text read through `readJobApplicationText` (the shape `getById` returns). */
export async function withJobApplicationText(ctx: Ctx, job: Job): Promise<Job> {
  const text = await readJobApplicationText(ctx, job);
  const merged: Job = { ...job };
  for (const field of JOB_APPLICATION_DETAIL_FIELDS) {
    if (text[field] === undefined) delete merged[field];
    else merged[field] = text[field];
  }
  return merged;
}

/**
 * The `jobApplications` fields that go with the text `next`: the legacy copy
 * while the dual write is on (the default); once it is off, the legacy fields
 * are cleared and `legacyTextCleared` marks a row whose text lives only in its
 * details row (`getMyJobs` joins those for old clients). `hasJobDescription`
 * either way.
 */
export async function mainRowTextPatch(
  ctx: Ctx,
  next: JobApplicationText,
): Promise<Partial<Pick<Job, JobApplicationDetailField | 'hasJobDescription' | 'legacyTextCleared'>>> {
  const legacy = (await stopsWritingLegacyDetailFields(ctx))
    ? { jobDescription: undefined, notes: undefined, legacyTextCleared: hasText(next) ? true : undefined }
    : { jobDescription: next.jobDescription, notes: next.notes, legacyTextCleared: undefined };
  return { ...legacy, hasJobDescription: Boolean(next.jobDescription?.trim()) };
}

/**
 * `jobs` as old clients expect them, text included: rows whose legacy copy was
 * cleared (`legacyTextCleared`) get their text from the details row; the rest
 * are returned as they are. Bounded by the caller's page of rows.
 */
export function withTextForClearedRows(ctx: Ctx, jobs: Job[]): Promise<Job[]> {
  return Promise.all(
    jobs.map((job) => (job.legacyTextCleared ? withJobApplicationText(ctx, job) : Promise.resolve(job))),
  );
}

/** Upsert the details row of `job` with the text `next`; no row is created for an application without text. */
export async function storeDetailsRow(
  ctx: MutationCtx,
  job: Pick<Job, '_id' | 'userId'>,
  existing: Details | null,
  next: JobApplicationText,
  now: number,
): Promise<void> {
  const stored = { jobDescription: next.jobDescription, notes: next.notes, updatedAt: now };
  if (existing) await ctx.db.patch(existing._id, stored);
  else if (hasText(next)) {
    await ctx.db.insert('jobApplicationDetails', { userId: job.userId, jobApplicationId: job._id, ...stored });
  }
}

/** The text after applying `change` to what `job` holds now (details row, else legacy fields). */
export function nextText(
  job: Job,
  existing: Details | null,
  change: Partial<Record<JobApplicationDetailField, string | undefined>>,
): JobApplicationText {
  const current = existing ? textOf(existing) : textOf(job);
  const next: JobApplicationText = { ...current };
  for (const field of JOB_APPLICATION_DETAIL_FIELDS) {
    if (!Object.prototype.hasOwnProperty.call(change, field)) continue;
    const value = change[field];
    if (value === undefined) delete next[field];
    else next[field] = value;
  }
  return next;
}

/** Rows per backfill page: 100 maximum-size applications (~30k characters each) stay well below the 16 MiB limits. */
export const DETAILS_BACKFILL_PAGE_SIZE = 100;
