import { AI_JOB_TYPES, isAiJobType, type AiJobType } from '../../../src/lib/constants/ai-job-types';

/**
 * How long one AI job may run, in one place: the per-call timeouts, the extra
 * calls each job type may make, the screenshot fetch, and the watchdog limit
 * that is derived from them. Raising any of these moves the watchdog with it,
 * so a job still running is never failed as stuck.
 */

/** One provider request on the background path (`processJob`). */
export const PER_CALL_TIMEOUT_MS = 90_000;

/**
 * One provider request on the synchronous user-MCP path (`runSync`). Its
 * caller (/api/me/[transport]) is bounded at maxDuration=60, so the call must
 * finish with headroom for the entitlements query, the action round-trip and
 * the save mutation; the sync path also makes no extra calls.
 */
export const SYNC_PER_CALL_TIMEOUT_MS = 45_000;

/** Transport retries the adapter makes for a job's first request; extra calls make none. */
export const FIRST_CALL_RETRIES = 1;

/** Every screenshot of one job is fetched back from Convex Storage within this deadline. */
export const IMAGE_FETCH_BUDGET_MS = 30_000;

/**
 * Extra full calls a background job may make after its first answer: the
 * truncation re-ask and the correction rerolls share them. Resume Builder gets
 * two because its grounding gate rejects more often; the rest one.
 */
const EXTRA_CALLS = {
  cvRoast: 1,
  salary: 1,
  linkedin: 1,
  coverLetter: 1,
  jobFit: 1,
  selfMapping: 1,
  selfMappingRefine: 1,
  mockInterviewVoice: 1,
  resumeBuilder: 2,
  resumeExtract: 1,
  resumeAssist: 1,
  resumeQuestions: 1,
  extractJob: 1,
  onboardingProfile: 1,
  onboardingFollowUp: 1,
} as const satisfies Record<AiJobType, number>;

/** The extra full calls a background job of `type` may make. */
export function extraCallBudget(type: string): number {
  return isAiJobType(type) ? EXTRA_CALLS[type] : 1;
}

/** The longest a background job of `type` can run once it starts, with every call timing out. */
export function worstCaseJobRuntimeMs(type: AiJobType): number {
  const firstCall = (1 + FIRST_CALL_RETRIES) * PER_CALL_TIMEOUT_MS;
  return IMAGE_FETCH_BUDGET_MS + firstCall + EXTRA_CALLS[type] * PER_CALL_TIMEOUT_MS;
}

/** Scheduler queue wait and the job's own mutations, outside its model calls. */
const QUEUE_SLACK_MS = 90_000;

/**
 * How long a job may stay pending or processing before the watchdog
 * (`failStuckJobs`) fails it: the slowest job type's worst case plus queue
 * slack, so it only fires on a hard-killed action (timeout, OOM, deploy).
 */
export const STUCK_JOB_TIMEOUT_MS = Math.max(...AI_JOB_TYPES.map(worstCaseJobRuntimeMs)) + QUEUE_SLACK_MS;
