// No imports: Convex bundles this module (no `@/` aliases) and the browser's
// auth form reads the same codes.

/**
 * The codes an auth failure carries as its ConvexError data. Convex appends
 * that data to the error message the client sees (the password sign-in proxy
 * keeps it when production redacts the rest), so the client recognizes a
 * failure by its code rather than by wording.
 */
export const AUTH_ERROR_CODES = {
  /** Unknown account, wrong password or lockout: one code, so no answer tells whether an address has an account. */
  invalidCredentials: 'INVALID_CREDENTIALS',
  /** The address belongs to an account that signs in another way. */
  emailAlreadyInUse: 'EMAIL_ALREADY_IN_USE',
  /** The inbox (Convex) or the IP (auth proxy) is over its auth email budget. */
  authEmailRateLimited: 'AUTH_EMAIL_RATE_LIMITED',
  /** A first sign-in from a provider that did not verify the address. */
  oauthEmailNotVerified: 'OAUTH_EMAIL_NOT_VERIFIED',
  /** LinkedIn sign-in while its server-side launch gate is closed. */
  linkedinAuthDisabled: 'LINKEDIN_AUTH_DISABLED',
  /** A new account while the tools are closed; existing ones still sign in. */
  signupsClosed: 'SIGNUPS_CLOSED',
} as const;

export type AuthErrorCode = (typeof AUTH_ERROR_CODES)[keyof typeof AUTH_ERROR_CODES];

const CODE_PATTERN = new RegExp(`\\b(${Object.values(AUTH_ERROR_CODES).join('|')})\\b`, 'i');

/** The auth code an error (or its message, in any case) carries, if any. */
export function authErrorCode(error: unknown): AuthErrorCode | null {
  const message = typeof error === 'string' ? error : error instanceof Error ? error.message : '';
  const match = message.match(CODE_PATTERN)?.[1];
  return match ? (match.toUpperCase() as AuthErrorCode) : null;
}
