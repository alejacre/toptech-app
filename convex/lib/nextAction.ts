/**
 * "Tu siguiente paso": the single next-best action for a job seeker, computed
 * on the server from their profile, tool runs and applications. Pure and
 * deterministic so it is unit-tested without a database; `jobSearch.ts` feeds
 * it. Keep it free of `@/` aliases and React: Convex bundles it.
 *
 * Priority, highest first (the first rule that applies and was not dismissed
 * with "Ya lo hice" wins):
 *  1. No onboarding profile.
 *  2. An interview in the next 7 days without Mock Interview practice for it.
 *  3. An application waiting on the company 7+ days since the last contact,
 *     with no next action planned: follow up (`followUpDue`).
 *  4. Never ran CV Roast.
 *  5. No applications yet.
 *  6. The most recently touched saved/preparing application: tailor Mi CV,
 *     then a cover letter, then mark it applied.
 *  7. Never ran Brand Boost.
 *  8. Otherwise: add another offer.
 */

import { followUpDue } from './jobApplicationPending';
import { isEnded, isInterviewing, isPrepStage } from './jobApplicationStatus';
import { DAY_MS } from './time';

export const INTERVIEW_SOON_MS = 7 * DAY_MS;

export type NextActionKind =
  | 'profile'
  | 'interviewPrep'
  | 'followUp'
  | 'cvRoast'
  | 'addApplication'
  | 'tailorCv'
  | 'coverLetter'
  | 'markApplied'
  | 'brandBoost'
  | 'anotherApplication';

export interface NextActionJob {
  id: string;
  company: string;
  role: string;
  status: string;
  appliedAt?: number;
  interviewAt?: number;
  interviewDates?: number[];
  statusHistory?: Array<{ status: string; at: number }>;
  lastInteractionAt?: number;
  followedUpAt?: number;
  nextActionDueAt?: number;
  updatedAt: number;
  prep: { cvRoast: boolean; coverLetter: boolean; salary: boolean; mockInterview: boolean; resume: boolean };
}

export interface NextActionInput {
  hasProfile: boolean;
  roastCount: number;
  latestRoastScore?: number;
  linkedinCount: number;
  hasSavedResume: boolean;
  jobs: NextActionJob[];
  /** Action keys the user marked "Ya lo hice". */
  dismissed: ReadonlySet<string>;
  now: number;
}

export interface NextAction {
  /** Stable id: the kind, plus the application for per-job actions. */
  key: string;
  kind: NextActionKind;
  /** In-app path with the context prefilled (jobId, saved CV). */
  href: string;
  job?: { id: string; company: string; role: string };
  params: { score?: number; days?: number; date?: number };
  /** Rough effort shown on the button. */
  minutes: number;
}

function jobRef(job: NextActionJob) {
  return { id: job.id, company: job.company, role: job.role };
}

function withJob(path: string, job?: NextActionJob, extra?: string): string {
  const params = [job ? `jobId=${job.id}` : null, extra ?? null].filter(Boolean);
  return params.length ? `${path}?${params.join('&')}` : path;
}

/** Every applicable action in priority order; the caller keeps the first not dismissed. */
export function rankNextActions(input: NextActionInput): NextAction[] {
  const { now } = input;
  const actions: NextAction[] = [];

  if (!input.hasProfile) {
    actions.push({ key: 'profile', kind: 'profile', href: '/onboarding', params: {}, minutes: 3 });
  }

  const upcoming = input.jobs
    .filter(
      (job) =>
        job.interviewAt !== undefined &&
        job.interviewAt >= now &&
        job.interviewAt - now <= INTERVIEW_SOON_MS &&
        !job.prep.mockInterview &&
        !isEnded(job.status),
    )
    .sort((a, b) => (a.interviewAt ?? 0) - (b.interviewAt ?? 0));
  for (const job of upcoming) {
    actions.push({
      key: `interviewPrep:${job.id}`,
      kind: 'interviewPrep',
      href: withJob('/mock-interview', job),
      job: jobRef(job),
      params: { date: job.interviewAt, days: Math.max(0, Math.round(((job.interviewAt ?? now) - now) / DAY_MS)) },
      minutes: 15,
    });
  }

  const stale = input.jobs
    .flatMap((job) => {
      const followUp = followUpDue(job, now);
      return followUp ? [{ job, days: followUp.days }] : [];
    })
    .sort((a, b) => b.days - a.days);
  for (const { job, days } of stale) {
    actions.push({
      key: `followUp:${job.id}`,
      kind: 'followUp',
      href: `/applications?job=${job.id}`,
      job: jobRef(job),
      params: { days },
      minutes: 5,
    });
  }

  const active = input.jobs.filter((job) => isPrepStage(job.status)).sort((a, b) => b.updatedAt - a.updatedAt)[0];

  if (input.roastCount === 0) {
    actions.push({
      key: 'cvRoast',
      kind: 'cvRoast',
      href: withJob('/cv-roast', active, input.hasSavedResume ? 'source=saved' : undefined),
      job: active && jobRef(active),
      params: {},
      minutes: 2,
    });
  }

  if (input.jobs.length === 0) {
    actions.push({
      key: 'addApplication',
      kind: 'addApplication',
      href: '/applications?new=1',
      params: {},
      minutes: 2,
    });
  }

  if (active) {
    const score = input.latestRoastScore;
    if (!active.prep.resume) {
      actions.push({
        key: `tailorCv:${active.id}`,
        kind: 'tailorCv',
        href: withJob('/resume-builder', active),
        job: jobRef(active),
        params: score === undefined ? {} : { score },
        minutes: 3,
      });
    }
    if (!active.prep.coverLetter) {
      actions.push({
        key: `coverLetter:${active.id}`,
        kind: 'coverLetter',
        href: withJob('/cover-letter', active),
        job: jobRef(active),
        params: {},
        minutes: 2,
      });
    }
    actions.push({
      key: `markApplied:${active.id}`,
      kind: 'markApplied',
      href: `/applications?job=${active.id}`,
      job: jobRef(active),
      params: {},
      minutes: 1,
    });
  }

  for (const job of input.jobs.filter((j) => isInterviewing(j.status) && !j.prep.mockInterview)) {
    if (actions.some((action) => action.key === `interviewPrep:${job.id}`)) continue;
    actions.push({
      key: `interviewPrep:${job.id}`,
      kind: 'interviewPrep',
      href: withJob('/mock-interview', job),
      job: jobRef(job),
      params: job.interviewAt ? { date: job.interviewAt } : {},
      minutes: 15,
    });
  }

  if (input.linkedinCount === 0) {
    actions.push({ key: 'brandBoost', kind: 'brandBoost', href: '/brand-boost', params: {}, minutes: 3 });
  }

  actions.push({
    key: 'anotherApplication',
    kind: 'anotherApplication',
    href: '/applications?new=1',
    params: {},
    minutes: 2,
  });
  return actions;
}

/** The next-best action: the highest-priority one the user has not dismissed. */
export function pickNextAction(input: NextActionInput): NextAction {
  const ranked = rankNextActions(input);
  // `anotherApplication` is the fallback and is never dismissible for good.
  return ranked.find((action) => !input.dismissed.has(action.key)) ?? ranked[ranked.length - 1];
}
