/**
 * Utility functions for parsing and handling authentication errors
 */
import { EMAIL_REJECTION_CODES, type EmailRejectionCode } from '@/lib/constants/validation';
import { AUTH_ERROR_CODES, authErrorCode } from '../../../convex/lib/authErrors';

// Auth failures that carry one of our codes (convex/lib/authErrors.ts) are
// matched by code; the keyword lists cover wording from Convex Auth and providers.

const VERIFICATION_KEYWORDS = ['email-verification', 'verification', 'not verified', 'could not verify'];
const INVALID_CODE_KEYWORDS = ['invalid', 'expired'];
const ACCOUNT_EXISTS_KEYWORDS = ['already exists', 'already registered'];
const INVALID_CREDENTIALS_KEYWORDS = [
  'invalid password',
  'invalid credentials',
  'incorrect password',
  'wrong password',
  // Convex Auth's own codes, visible where the deployment does not redact them.
  'invalidsecret',
  'invalidaccountid',
  'toomanyfailedattempts',
];

export function parseAuthError(error: unknown): string {
  if (!(error instanceof Error)) return '';
  return error.message.toLowerCase();
}

export function isVerificationError(message: string): boolean {
  return VERIFICATION_KEYWORDS.some((keyword) => message.includes(keyword));
}

/** A rejected or expired code; a failure carrying one of our auth codes (e.g. INVALID_CREDENTIALS) is not one. */
export function isInvalidCodeError(message: string): boolean {
  return authErrorCode(message) === null && INVALID_CODE_KEYWORDS.some((keyword) => message.includes(keyword));
}

export function isAccountExistsError(message: string): boolean {
  return ACCOUNT_EXISTS_KEYWORDS.some((keyword) => message.includes(keyword));
}

export function isInvalidCredentialsError(message: string): boolean {
  return (
    authErrorCode(message) === AUTH_ERROR_CODES.invalidCredentials ||
    INVALID_CREDENTIALS_KEYWORDS.some((keyword) => message.includes(keyword))
  );
}

export function isEmailAlreadyInUseError(message: string): boolean {
  return authErrorCode(message) === AUTH_ERROR_CODES.emailAlreadyInUse;
}

export function isAuthEmailRateLimitedError(message: string): boolean {
  return authErrorCode(message) === AUTH_ERROR_CODES.authEmailRateLimited;
}

/**
 * Extracts the rejection code thrown as `ConvexError({ code: 'EMAIL_REJECTED', reason })`.
 * Convex serializes the error data as JSON inside the message, so we match on the reason token.
 */
export function parseEmailRejectedReason(message: string): EmailRejectionCode | null {
  if (!message.includes('email_rejected') && !message.includes('EMAIL_REJECTED')) return null;
  const upper = message.toUpperCase();
  for (const code of EMAIL_REJECTION_CODES) {
    if (upper.includes(code)) return code;
  }
  return null;
}
