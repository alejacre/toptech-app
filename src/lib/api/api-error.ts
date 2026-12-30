/**
 * Stable `code` of the 403 an AI tool route returns when the user's plan has
 * no uses left for that tool (`withEntitlement`). The UI branches on it and
 * shows translated copy with a way to /pricing instead of the raw `error`.
 */
export const PLAN_LIMIT_CODE = 'plan_limit';

/** A failed API call the UI can branch on by `code` instead of by message. */
export class ApiError extends Error {
  readonly code: string | undefined;

  constructor(message: string, code?: string) {
    super(message);
    this.name = 'ApiError';
    this.code = code;
  }
}

/**
 * The error for a failed API body (`{ success: false, error, code }`): its
 * `error` text (or `fallback`) as the message, its `code` kept for branching.
 */
export function apiErrorFromBody(body: unknown, fallback: string): ApiError {
  const data = body && typeof body === 'object' ? (body as { error?: unknown; code?: unknown }) : {};
  const message = typeof data.error === 'string' && data.error ? data.error : fallback;
  return new ApiError(message, typeof data.code === 'string' ? data.code : undefined);
}

/** True when an AI tool route refused because the plan has no uses left. */
export function isPlanLimitError(error: unknown): boolean {
  return error instanceof ApiError && error.code === PLAN_LIMIT_CODE;
}
