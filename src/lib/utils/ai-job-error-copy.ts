import { AI_JOB_ERRORS, AI_REFUSALS, type AiJobErrorCode, type AiRefusalCode } from '@/lib/constants/ai-job-errors';

/**
 * The one copy policy for a failed AI run, started from a tool page, the
 * onboarding or a Mi CV hook: a known machine code becomes its translated
 * message key, and anything else (a raw provider or validator message)
 * collapses to the caller's fallback. Server text is never shown as is.
 */

/** Codes the tool routes answer with besides the persisted job codes. */
export const TOOL_REQUEST_ERRORS = {
  /** HTTP 429 from the IP rate limiter, whose body carries only Spanish text. */
  rateLimited: 'RATE_LIMITED',
  /** HTTP 413: Vercel refuses an oversized body before the route runs. */
  payloadTooLarge: 'PAYLOAD_TOO_LARGE',
} as const;

type ToolRequestErrorCode = (typeof TOOL_REQUEST_ERRORS)[keyof typeof TOOL_REQUEST_ERRORS];
/** Codes with copy of their own; `PROVIDER_FAILURE` has none, so it gets the caller's fallback. */
type KnownCode = Exclude<AiJobErrorCode, typeof AI_JOB_ERRORS.providerFailure> | AiRefusalCode | ToolRequestErrorCode;

/**
 * Per-caller message keys by machine error code. `default` covers any code
 * without copy of its own.
 */
export type AiJobErrorOverrides = Partial<Record<KnownCode | 'default', string>>;

/** Full message keys (from the messages root), one per code with copy. */
const KEY_BY_CODE: Record<KnownCode, string> = {
  [AI_JOB_ERRORS.cvTooLong]: 'errors.jobError.cvTooLong',
  [AI_JOB_ERRORS.malformedToolOutput]: 'errors.jobError.malformedOutput',
  [AI_JOB_ERRORS.timeout]: 'errors.jobError.timeout',
  [AI_JOB_ERRORS.aiDisabled]: 'errors.jobError.aiDisabled',
  [AI_REFUSALS.failedJobCap]: 'errors.jobError.failedJobCap',
  [AI_REFUSALS.usageCeiling]: 'errors.jobError.usageCeiling',
  [TOOL_REQUEST_ERRORS.rateLimited]: 'errors.api.rateLimit',
  [TOOL_REQUEST_ERRORS.payloadTooLarge]: 'errors.api.generic',
};

const GENERIC_KEY = 'errors.jobError.generic';

/**
 * Keys a route may name itself (`{ errorKey }` from /api/analyze-linkedin): its
 * validation copy under `errors.personalBrand.*`. Any other key is ignored.
 */
const SERVER_ERROR_KEYS: ReadonlySet<string> = new Set([
  'personalBrand.invalidMode',
  'personalBrand.pdfTooShort',
  'personalBrand.pdfTooLong',
  'personalBrand.tooFewScreenshots',
  'personalBrand.tooManyScreenshots',
  'personalBrand.screenshotsTooLarge',
  'personalBrand.imageTooLarge',
  'personalBrand.invalidImageType',
  'personalBrand.targetRoleRequired',
  'personalBrand.targetRoleTooLong',
  'personalBrand.consentRequired',
]);

function isKnownCode(code: string): code is KnownCode {
  return code in KEY_BY_CODE;
}

/**
 * Map an error code (a persisted `aiJobs.error`, a route `code` or `errorKey`)
 * to a full message key, for a translator at the messages root. Overrides are
 * full keys too. Never returns the input unless it is one of the route keys.
 */
export function aiJobErrorKey(code: string | null | undefined, overrides: AiJobErrorOverrides = {}): string {
  if (code && isKnownCode(code)) return overrides[code] ?? KEY_BY_CODE[code];
  if (code && SERVER_ERROR_KEYS.has(code)) return `errors.${code}`;
  return overrides.default ?? GENERIC_KEY;
}

const ERRORS_NAMESPACE = 'errors.';

/**
 * `aiJobErrorKey` for a translator scoped to `errors` (the Mi CV hooks):
 * overrides and the result are keys under `errors.*`.
 */
export function resolveAiJobErrorKey(code: string | null | undefined, overrides: AiJobErrorOverrides = {}): string {
  const fullOverrides = Object.fromEntries(
    Object.entries(overrides).map(([forCode, key]) => [forCode, `${ERRORS_NAMESPACE}${key}`]),
  ) as AiJobErrorOverrides;
  return aiJobErrorKey(code, fullOverrides).slice(ERRORS_NAMESPACE.length);
}
