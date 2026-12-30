import { isAppClosed } from '../../src/lib/app-closed/flag';

/**
 * Every job-search email (weekly plan, follow-up nudge, interview reminder,
 * deadline and thank-you reminders) passes this gate. It fails closed:
 *
 * - `JOB_SEARCH_EMAILS_ENABLED` must be the exact string `true`; anything else
 *   (unset included) sends nothing, and neither does it once the tools are
 *   closed (`isAppClosed`).
 * - `JOB_SEARCH_EMAILS_ALLOWLIST` (optional, comma-separated) limits recipients
 *   to those addresses, so a beta on the dev deployment only emails testers.
 */
type Env = Record<string, string | undefined>;

export function jobSearchEmailsEnabled(env: Env = process.env): boolean {
  return env.JOB_SEARCH_EMAILS_ENABLED === 'true' && !isAppClosed();
}

export function jobSearchEmailAllowlist(env: Env = process.env): Set<string> | null {
  const raw = env.JOB_SEARCH_EMAILS_ALLOWLIST?.trim();
  if (!raw) return null;
  return new Set(
    raw
      .split(',')
      .map((email) => email.trim().toLowerCase())
      .filter(Boolean),
  );
}

export function canSendJobSearchEmail(email: string | undefined | null, env: Env = process.env): boolean {
  if (!email || !jobSearchEmailsEnabled(env)) return false;
  const allowlist = jobSearchEmailAllowlist(env);
  return allowlist === null || allowlist.has(email.trim().toLowerCase());
}

/** Kept for the frozen newsletter senders that import them from here. */
export { appUrl, unsubscribeLinks, type UnsubscribeLinks } from './email/env';
