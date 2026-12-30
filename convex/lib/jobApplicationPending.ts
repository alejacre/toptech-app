import type { Doc } from '../_generated/dataModel';
import { lastInteraction } from './jobApplicationFunnel';
import { isAwaitingAnswer, isEnded } from './jobApplicationStatus';
import { DAY_MS } from './time';

/** Days without contact after which a follow-up is suggested. */
export const FOLLOW_UP_AFTER_DAYS = 7;

type FollowUpJob = Pick<Doc<'jobApplications'>, 'appliedAt' | 'lastInteractionAt' | 'followedUpAt'> &
  Partial<Pick<Doc<'jobApplications'>, 'statusHistory' | 'interviewAt' | 'interviewDates'>> & {
    status: string;
  };

export type FollowUpState =
  /** Not waiting on the company: not sent yet, or past the point where a nudge helps (offer, ended). */
  | { kind: 'none' }
  /** Sent and waiting: a follow-up is suggested from `dueAt` on. */
  | { kind: 'wait' | 'due'; dueAt: number; days: number };

/** Interview dates of an application, from the list or the single legacy date. */
export function interviewDatesOf(job: Pick<FollowUpJob, 'interviewAt' | 'interviewDates'>): number[] {
  return job.interviewDates ?? (job.interviewAt !== undefined ? [job.interviewAt] : []);
}

/** The latest contact the follow-up rule counts: sent, followed up, a logged interaction, a status change or an interview. */
export function lastContactAt(job: Omit<FollowUpJob, 'status'>): number | undefined {
  const contacts = [
    lastInteraction(job),
    ...(job.statusHistory ?? []).map((entry) => entry.at),
    ...interviewDatesOf(job),
  ].filter((d): d is number => d !== undefined);
  return contacts.length > 0 ? Math.max(...contacts) : undefined;
}

/**
 * The one follow-up rule: an application waiting on the company (applied or
 * interviewing) is due for a follow-up FOLLOW_UP_AFTER_DAYS after the last
 * contact: sent, followed up, any logged interaction, a status change or an
 * interview. A scheduled interview counts from its date, so nothing is due
 * before it. Without any contact date the clock starts now.
 */
export function followUpState(job: FollowUpJob, now: number): FollowUpState {
  if (!isAwaitingAnswer(job.status)) return { kind: 'none' };
  const touched = lastContactAt(job) ?? now;
  const dueAt = touched + FOLLOW_UP_AFTER_DAYS * DAY_MS;
  return { kind: now >= dueAt ? 'due' : 'wait', dueAt, days: Math.max(0, Math.floor((now - touched) / DAY_MS)) };
}

/** A next action not yet overdue: it already says what to do. A date-only deadline lasts its whole day. */
export function hasPlannedNextAction(job: { nextActionDueAt?: number }, now: number): boolean {
  return job.nextActionDueAt !== undefined && job.nextActionDueAt + DAY_MS > now;
}

/**
 * Whether the app asks the user to follow up now: `followUpState` is due and
 * no next action is planned. The pending list, the next-step card and the
 * application workspace all ask this; null when no follow-up is asked for.
 */
export function followUpDue(
  job: FollowUpJob & { nextActionDueAt?: number },
  now: number,
): { dueAt: number; days: number } | null {
  const state = followUpState(job, now);
  if (state.kind !== 'due' || hasPlannedNextAction(job, now)) return null;
  return { dueAt: state.dueAt, days: state.days };
}

type Job = Pick<
  Doc<'jobApplications'>,
  | '_id'
  | 'company'
  | 'role'
  | 'status'
  | 'appliedAt'
  | 'interviewAt'
  | 'interviewDates'
  | 'offerOutcome'
  | 'contact'
  | 'lastInteractionAt'
  | 'followedUpAt'
  | 'nextAction'
  | 'nextActionDueAt'
  | 'statusHistory'
  | 'channel'
  | 'referral'
  | 'closedBy'
>;

export type PendingKind =
  'next_action_overdue' | 'next_action_due' | 'interview_soon' | 'thank_you' | 'follow_up' | 'offer_pending';

export interface PendingItem {
  kind: PendingKind;
  jobId: Job['_id'];
  company: string;
  role: string;
  /** The next action's text (next_action_*). */
  action?: string;
  /** Due date, interview date or past interview date, by kind. */
  at?: number;
  /** Days without contact (follow_up). */
  days?: number;
  contactName?: string;
}

const ORDER: PendingKind[] = [
  'next_action_overdue',
  'next_action_due',
  'interview_soon',
  'thank_you',
  'follow_up',
  'offer_pending',
];

/**
 * What the live tracker asks the user to do now, most urgent first: next
 * actions past their day or due within two days, interviews in the next 48 h,
 * a thank-you note in the 24 h after an interview, a follow-up after
 * FOLLOW_UP_AFTER_DAYS without contact (unless a next action is planned), and offers with no decision yet.
 * Rejected and closed applications ask for nothing.
 */
export function pendingItems(jobs: Job[], now: number): PendingItem[] {
  const items: PendingItem[] = [];
  for (const job of jobs) {
    if (isEnded(job.status)) continue;
    const base = {
      jobId: job._id,
      company: job.company,
      role: job.role,
      ...(job.contact?.name ? { contactName: job.contact.name } : {}),
    };
    if (job.nextActionDueAt !== undefined) {
      const action = job.nextAction ? { action: job.nextAction } : {};
      // A date-only deadline is that day's midnight: it is overdue once the whole day has passed.
      if (job.nextActionDueAt + DAY_MS <= now) {
        items.push({ kind: 'next_action_overdue', ...base, ...action, at: job.nextActionDueAt });
      } else if (job.nextActionDueAt <= now + 2 * DAY_MS) {
        items.push({ kind: 'next_action_due', ...base, ...action, at: job.nextActionDueAt });
      }
    }
    const dates = interviewDatesOf(job);
    const upcoming = dates.find((d) => d > now && d <= now + 2 * DAY_MS);
    if (upcoming !== undefined) items.push({ kind: 'interview_soon', ...base, at: upcoming });
    const justDone = [...dates].reverse().find((d) => d <= now && d > now - DAY_MS);
    if (justDone !== undefined) items.push({ kind: 'thank_you', ...base, at: justDone });
    const followUp = followUpDue(job, now);
    if (followUp) items.push({ kind: 'follow_up', ...base, days: followUp.days });
    if (job.status === 'offer' && (job.offerOutcome === undefined || job.offerOutcome === 'pending')) {
      items.push({ kind: 'offer_pending', ...base });
    }
  }
  return items.sort(
    (a, b) =>
      ORDER.indexOf(a.kind) - ORDER.indexOf(b.kind) || (a.at ?? 0) - (b.at ?? 0) || (b.days ?? 0) - (a.days ?? 0),
  );
}
