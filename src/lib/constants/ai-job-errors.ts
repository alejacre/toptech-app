import { AI_DISABLED_CODE } from '../ai/kill-switch';

export const AI_JOB_ERRORS = {
  cvTooLong: 'CV_TOO_LONG',
  timeout: 'JOB_TIMEOUT',
  malformedToolOutput: 'MALFORMED_TOOL_OUTPUT',
  /** The AI kill switch is on (`AI_DISABLED=true`); no provider call was made. */
  aiDisabled: AI_DISABLED_CODE,
  /** Any other failure (provider error, network, unexpected). Details stay server-side. */
  providerFailure: 'PROVIDER_FAILURE',
} as const;

export type AiJobErrorCode = (typeof AI_JOB_ERRORS)[keyof typeof AI_JOB_ERRORS];

/**
 * Codes Convex throws (as `ConvexError(code)`, which keeps the code in
 * production) when it refuses to start AI work. They are never stored on a
 * job; API routes and the MCP translate them with `src/lib/ai/refusal-copy.ts`
 * (copy under `errors.jobError.*` in messages/*.json).
 */
export const AI_REFUSALS = {
  /** `MAX_FAILED_AI_JOBS_PER_DAY` failed or timed-out attempts in 24 h. */
  failedJobCap: 'AI_FAILED_JOB_CAP',
  /** An unlimited account reached its internal ceiling. */
  usageCeiling: 'AI_USAGE_CEILING',
} as const;

export type AiRefusalCode = (typeof AI_REFUSALS)[keyof typeof AI_REFUSALS];
