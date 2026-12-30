import { ConvexError } from 'convex/values';
import type { WithoutSystemFields } from 'convex/server';
import type { Doc, Id } from '../_generated/dataModel';
import type { MutationCtx } from '../_generated/server';
import { internal } from '../_generated/api';
import { recordJobSearchEvent } from '../jobSearchEvents';
import { cascadeJobApplicationDelete } from './jobApplicationLinks';
import {
  loadDetailsRow,
  mainRowTextPatch,
  nextText,
  storeDetailsRow,
  textOf,
  touchesText,
} from './jobApplicationDetails';
import { interviewDatesOf } from './jobApplicationPending';
import { displayStatus, isPrepStage, isSent, type JobApplicationStatus } from './jobApplicationStatus';
import {
  isTrackerDateInRange,
  normalizeJobApplicationCreate,
  type JobApplicationCreateFields,
} from './jobApplicationValidation';
import type { TOOL_TRIGGERS } from './features';
import type { PrepStep } from './tables';

/**
 * The one write path of a job application. Every mutation that creates,
 * changes or deletes one goes through `insertJobApplication`,
 * `writeJobApplication` or `removeJobApplication`, which apply the status
 * and schedule rules, stamp `updatedAt`, and then run the follow-up work
 * (`afterChange`): the status event, the badges, the follow-up completion and
 * the delete cascade. The job description and notes also go to the
 * application's `jobApplicationDetails` row (`lib/jobApplicationDetails.ts`).
 * The reminder crons' bookkeeping writes
 * (`jobSearchReminders`) stay outside on purpose: they must not count as
 * activity.
 */

type Job = Doc<'jobApplications'>;
type Status = Job['status'];

const MAX_HISTORY = 50;
const MAX_INTERVIEW_DATES = 10;

type StatusPatch = Pick<Job, 'status'> & Partial<Pick<Job, 'statusHistory' | 'appliedAt'>>;

/**
 * The patch for a status change: the new status, one more history entry, and
 * `appliedAt` the first time the application is sent (an explicit date wins).
 * A no-op change keeps the history as is.
 */
export function statusChangePatch(
  job: Pick<Job, 'status' | 'statusHistory' | 'appliedAt'> | null,
  status: Status,
  now: number,
  appliedAt?: number,
): StatusPatch {
  const patch: StatusPatch = { status };
  if (!job || job.status !== status) {
    patch.statusHistory = [...(job?.statusHistory ?? []), { status, at: now }].slice(-MAX_HISTORY);
  }
  if (appliedAt !== undefined) patch.appliedAt = appliedAt;
  else if (isSent(status) && !job?.appliedAt) patch.appliedAt = now;
  return patch;
}

/** Sorted, deduplicated interview dates and the next one (or the latest if all passed). */
export function interviewSchedule(dates: number[], now: number): { interviewDates: number[]; interviewAt?: number } {
  const interviewDates = [...new Set(dates)].sort((a, b) => a - b);
  const upcoming = interviewDates.find((date) => date >= now);
  return { interviewDates, interviewAt: upcoming ?? interviewDates[interviewDates.length - 1] };
}

function assertInterviewDates(dates: number[], now: number): void {
  if (dates.length > MAX_INTERVIEW_DATES) throw new ConvexError('Too many interview dates');
  if (dates.some((date) => !isTrackerDateInRange(date, now))) {
    throw new ConvexError('Invalid interview date');
  }
}

/** What changes the interview schedule: every date, or only when the next interview is. */
type ScheduleChange = { interviewDates: number[] } | { interviewAt: number };

/**
 * The schedule rule: `interviewDates` and `interviewAt` always move together.
 * A full list replaces every date (up to 10, five years back to one year
 * ahead); a bare upcoming `interviewAt` says when the next interview is, so
 * it replaces the earliest upcoming date (or is added when none is upcoming);
 * a past one is added. Every other date stays. `interviewAt` follows the next
 * upcoming date and the 48 h reminder re-arms when it moves. Dates on an
 * application not sent or just sent imply it is interviewing.
 */
function schedulePatch(job: Job, change: ScheduleChange, now: number) {
  let dates: number[];
  if ('interviewDates' in change) {
    assertInterviewDates(change.interviewDates, now);
    dates = change.interviewDates;
  } else {
    assertInterviewDates([change.interviewAt], now);
    const current = [...interviewDatesOf(job)].sort((a, b) => a - b);
    const next = current.findIndex((date) => date >= now);
    // A past date records an interview that happened: it never moves the next one.
    const replacesNext = next !== -1 && change.interviewAt >= now;
    dates = replacesNext
      ? current.map((d, i) => (i === next ? change.interviewAt : d))
      : [...new Set([...current, change.interviewAt])];
    if (dates.length > MAX_INTERVIEW_DATES) throw new ConvexError('Too many interview dates');
  }
  const schedule = interviewSchedule(dates, now);
  return {
    patch: {
      interviewDates: schedule.interviewDates,
      interviewAt: schedule.interviewAt,
      ...(schedule.interviewAt !== job.interviewAt ? { interviewRemindedFor: undefined } : {}),
    },
    movesToInterviewing: schedule.interviewDates.length > 0 && (isPrepStage(job.status) || job.status === 'applied'),
  };
}

/** A prep step a finished tool run can be linked for (the resume step is ticked by Mi CV itself). */
export type LinkableStep = Extract<PrepStep, (typeof TOOL_TRIGGERS)[number]>;

/** Where a change came from; it names the source in the events it records. */
export type JobApplicationChangeSource = 'edit' | 'status' | 'interview_date' | 'workspace' | 'link';

export interface JobApplicationChange {
  /** Already validated field values; an `undefined` value removes the field. */
  fields?: Partial<WithoutSystemFields<Job>>;
  /** The new status ('wishlist' is stored as 'saved'). */
  status?: JobApplicationStatus;
  /** Every interview date (replaces them all). Wins over `interviewAt`. */
  interviewDates?: number[];
  /** When the next interview is. */
  interviewAt?: number;
  /** A tool run was linked to the application: that prep step may now count. */
  linkedStep?: LinkableStep;
}

/**
 * Validate and insert a tracker entry for `userId`. Creation is not a status
 * change: the given status is kept as is and no status event is recorded.
 */
export async function insertJobApplication(
  ctx: MutationCtx,
  userId: Id<'users'>,
  status: JobApplicationStatus,
  fields: JobApplicationCreateFields,
): Promise<Id<'jobApplications'>> {
  const now = Date.now();
  const normalized = normalizeJobApplicationCreate(fields);
  const text = textOf(normalized);
  const id = await ctx.db.insert('jobApplications', {
    userId,
    ...normalized,
    ...(await mainRowTextPatch(ctx, text)),
    ...statusChangePatch(null, displayStatus(status), now, normalized.appliedAt),
    ...(normalized.interviewAt !== undefined ? { interviewDates: [normalized.interviewAt] } : {}),
    createdAt: now,
    updatedAt: now,
  });
  await storeDetailsRow(ctx, { _id: id, userId }, null, text, now);
  await afterChange(ctx, userId, null, (await ctx.db.get(id))!, 'edit');
  return id;
}

/** Apply `change` to the caller's application `job` and run its follow-up work. Returns the stored row. */
export async function writeJobApplication(
  ctx: MutationCtx,
  job: Job,
  change: JobApplicationChange,
  source: JobApplicationChangeSource,
): Promise<Job> {
  const now = Date.now();
  const fields = change.fields ?? {};
  const merged = { ...job, ...fields } as Job;
  const scheduleChange: ScheduleChange | undefined =
    change.interviewDates !== undefined
      ? { interviewDates: change.interviewDates }
      : change.interviewAt !== undefined
        ? { interviewAt: change.interviewAt }
        : undefined;
  const schedule = scheduleChange && schedulePatch(job, scheduleChange, now);
  // An explicit status wins over the one interview dates imply.
  const nextStatus =
    change.status !== undefined
      ? displayStatus(change.status)
      : schedule?.movesToInterviewing
        ? ('interviewing' as const)
        : undefined;
  let textPatch = {};
  if (touchesText(fields)) {
    const details = await loadDetailsRow(ctx, job);
    const text = nextText(job, details, fields);
    await storeDetailsRow(ctx, job, details, text, now);
    textPatch = await mainRowTextPatch(ctx, text);
  }
  const patch = {
    ...fields,
    ...textPatch,
    ...schedule?.patch,
    ...(nextStatus === undefined ? {} : statusChangePatch(merged, nextStatus, now, fields.appliedAt)),
    updatedAt: now,
  };
  await ctx.db.patch(job._id, patch);
  const after = { ...job, ...patch } as Job;
  await afterChange(ctx, job.userId, job, after, source, {
    statusSource: change.status !== undefined ? source : 'interview_date',
    linkedStep: change.linkedStep,
  });
  return after;
}

/** Delete the caller's application `job`; whatever linked to it is settled by the cascade. */
export async function removeJobApplication(ctx: MutationCtx, job: Job): Promise<void> {
  await ctx.db.delete(job._id);
  await afterChange(ctx, job.userId, job, null, 'edit');
}

/** Fields `achievements.checkAndAward` reads from the user's applications. */
const BADGE_FIELDS = ['status', 'statusHistory', 'appliedAt', 'interviewAt', 'interviewDates', 'offerOutcome'] as const;

const badgeFieldsChanged = (before: Job, after: Job) =>
  BADGE_FIELDS.some((field) => JSON.stringify(before[field]) !== JSON.stringify(after[field]));

/**
 * The follow-up work of every application change, in one place: the delete
 * cascade, the status event when the status changed, the badges when
 * something they read changed, and the follow-up completion when
 * `followedUpAt` is newly set.
 */
async function afterChange(
  ctx: MutationCtx,
  userId: Id<'users'>,
  before: Job | null,
  after: Job | null,
  source: JobApplicationChangeSource,
  detail: { statusSource?: JobApplicationChangeSource; linkedStep?: LinkableStep } = {},
): Promise<void> {
  if (!after) {
    if (before) await cascadeJobApplicationDelete(ctx, userId, before._id);
    return;
  }
  if (!before) {
    await ctx.runMutation(internal.achievements.checkAndAward, { userId, trigger: 'jobApplication' });
    return;
  }
  if (after.status !== before.status) {
    // updateStatus has always recorded its changes without a source.
    const statusSource = detail.statusSource === 'status' ? undefined : detail.statusSource;
    await recordJobSearchEvent(ctx, userId, 'application_status_changed', {
      from: before.status,
      to: after.status,
      ...(statusSource && { source: statusSource }),
    });
  }
  if (detail.linkedStep) {
    await ctx.runMutation(internal.achievements.checkAndAward, { userId, trigger: detail.linkedStep });
    await recordJobSearchEvent(ctx, userId, 'tool_run_linked_to_application', {
      feature: detail.linkedStep,
      source: 'prompt',
    });
  } else if (badgeFieldsChanged(before, after)) {
    await ctx.runMutation(internal.achievements.checkAndAward, { userId, trigger: 'jobApplication' });
  }
  if (after.followedUpAt !== undefined && after.followedUpAt !== before.followedUpAt) {
    await recordJobSearchEvent(ctx, userId, 'next_action_completed', { kind: 'followUp', source });
  }
}
