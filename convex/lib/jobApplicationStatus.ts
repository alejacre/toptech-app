import { v, type VLiteral } from 'convex/values';
import type { Doc } from '../_generated/dataModel';

/**
 * The job application status vocabulary and what each status means. Keep it
 * free of `@/` aliases and React: Convex bundles it and the UI imports it.
 *
 * 'wishlist' was merged into 'saved' and 'interview' is the legacy name of
 * 'interviewing'; both stay accepted for older clients and rows.
 */
export const JOB_APPLICATION_STATUSES = [
  'wishlist',
  'saved',
  'preparing',
  'applied',
  'interview',
  'interviewing',
  'offer',
  'rejected',
  'closed',
] as const;

export type JobApplicationStatus = (typeof JOB_APPLICATION_STATUSES)[number];

/** Matches `schema.ts` `jobApplications.status` (checked by the status test). */
export const jobApplicationStatusValidator = v.union(
  ...(JOB_APPLICATION_STATUSES.map((status) => v.literal(status)) as [
    VLiteral<JobApplicationStatus>,
    ...VLiteral<JobApplicationStatus>[],
  ]),
);

/** What became of an offer; matches `schema.ts` `jobApplications.offerOutcome`. */
export const offerOutcomeValidator = v.union(v.literal('pending'), v.literal('accepted'), v.literal('declined'));

/** Not sent yet: the user is still choosing or preparing the application. */
const PREP_STAGE: ReadonlySet<string> = new Set(['wishlist', 'saved', 'preparing']);
/** Currently sent: moving into one stamps `appliedAt` once. */
export const SENT_STATUSES: ReadonlySet<string> = new Set(['applied', 'interview', 'interviewing', 'offer']);
/** Sent at some point, including the ones the company said no to. */
export const EVER_SENT_STATUSES: ReadonlySet<string> = new Set([...SENT_STATUSES, 'rejected']);
/** Over: 'rejected' (the company said no) or 'closed' (ended by the user or the company; see `closedBy`). */
export const ENDED_STATUSES: ReadonlySet<string> = new Set(['rejected', 'closed']);
export const INTERVIEW_STATUSES: ReadonlySet<string> = new Set(['interview', 'interviewing']);
/** Sent and waiting on the company: a follow-up can help. */
const AWAITING_ANSWER: ReadonlySet<string> = new Set(['applied', 'interview', 'interviewing']);

export const isEnded = (status: string): boolean => ENDED_STATUSES.has(status);
export const isOpen = (status: string): boolean => !isEnded(status);

/** Upper bound for reading all of a user's applications (far above any real tracker): lists and counts stay bounded. */
export const APPLICATION_COUNT_LIMIT = 2000;
export const isSent = (status: string): boolean => SENT_STATUSES.has(status);
/** The status says the application went out at some point (rejected included). */
export const showsSent = (status: string): boolean => EVER_SENT_STATUSES.has(status);
export const isInterviewing = (status: string): boolean => INTERVIEW_STATUSES.has(status);
export const isPrepStage = (status: string): boolean => PREP_STAGE.has(status);
export const isAwaitingAnswer = (status: string): boolean => AWAITING_ANSWER.has(status);

/** The status the app shows and returns: 'wishlist' as 'saved'. */
export function displayStatus<S extends JobApplicationStatus>(status: S): Exclude<S, 'wishlist'> | 'saved' {
  return (status === 'wishlist' ? 'saved' : status) as Exclude<S, 'wishlist'> | 'saved';
}

type StatusTrail = Pick<Doc<'jobApplications'>, 'status' | 'statusHistory'>;

function statusesSeen(job: StatusTrail): string[] {
  return [job.status, ...(job.statusHistory ?? []).map((entry) => entry.status)];
}

/** Reached an interview at some point: an interview status, a scheduled date or an offer. */
export function hasInterviewed(
  job: StatusTrail & Partial<Pick<Doc<'jobApplications'>, 'interviewDates' | 'interviewAt'>>,
): boolean {
  const seen = statusesSeen(job);
  return (
    seen.includes('offer') || seen.some(isInterviewing) || (job.interviewDates?.length ?? 0) > 0 || !!job.interviewAt
  );
}

/** Sent at some point ("Enviadas"), even if it moved back to "Por enviar" or was rejected. */
export function wasSent(job: StatusTrail & Partial<Pick<Doc<'jobApplications'>, 'appliedAt'>>): boolean {
  return job.appliedAt !== undefined || statusesSeen(job).some((s) => EVER_SENT_STATUSES.has(s));
}
