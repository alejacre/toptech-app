/**
 * Email validation — client-safe subset.
 * Rejects invalid format, obvious typos in provider domains, and generic test aliases,
 * through the checks shared with Convex (`checkEmailBasics`).
 * Server (Convex) additionally rejects disposable providers and gibberish local parts;
 * see convex/lib/emailValidation.ts.
 */
import { checkEmailBasics, type EmailBasicsRejectionCode } from '@/lib/constants/validation';

export type EmailValidationResult = { ok: true } | { ok: false; code: EmailBasicsRejectionCode; suggestion?: string };

/**
 * Client-safe validator. Does NOT check disposable providers (server does).
 */
export function validateEmail(email: string): EmailValidationResult {
  const result = checkEmailBasics(email);
  return result.ok ? { ok: true } : result;
}
