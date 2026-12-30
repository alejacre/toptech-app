/**
 * Validation constants and utilities.
 *
 * Keep this module import-free: the Convex backend reuses it.
 */

/**
 * `feature` and `phase` of an error report: an identifier such as `cvRoast`
 * or `resume_document_create`. Both are grouped into object keys (admin stats,
 * the daily digest), so `/api/error-log` and `errorLogs.submit` refuse
 * anything a Convex field name cannot hold ('$', non-ASCII) or that could pose
 * as an escaped bucket ('?') or a prototype key ('__proto__').
 */
export const ERROR_LOG_KEY_PATTERN = /^[A-Za-z][A-Za-z0-9_-]{0,63}$/;

// RFC 5322 compliant email regex (simplified but robust)
// Requires: valid local part, @ symbol, domain with at least one dot, TLD of 2+ chars
export const EMAIL_REGEX =
  /^[a-zA-Z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?(?:\.[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?)+$/;

export function isValidEmail(email: string): boolean {
  return EMAIL_REGEX.test(email);
}

/** Mistyped provider domains and the domain the user most likely meant. */
const EMAIL_TYPO_DOMAINS: Readonly<Record<string, string>> = {
  // gmail
  'gmail.con': 'gmail.com',
  'gmail.cmo': 'gmail.com',
  'gmail.xom': 'gmail.com',
  'gmail.ocm': 'gmail.com',
  'gmail.co': 'gmail.com',
  'gmail.cm': 'gmail.com',
  'gmail.om': 'gmail.com',
  'gmial.com': 'gmail.com',
  'gmaill.com': 'gmail.com',
  'gmai.com': 'gmail.com',
  'gmal.com': 'gmail.com',
  'gamil.com': 'gmail.com',
  // hotmail
  'hotmail.con': 'hotmail.com',
  'hotmai.com': 'hotmail.com',
  'hotmial.com': 'hotmail.com',
  'hotmial.es': 'hotmail.es',
  'hotmal.com': 'hotmail.com',
  // outlook
  'outlook.con': 'outlook.com',
  'outlok.com': 'outlook.com',
  'outloo.com': 'outlook.com',
  // yahoo
  'yahoo.con': 'yahoo.com',
  'yaho.com': 'yahoo.com',
  'yaho.es': 'yahoo.es',
  // icloud
  'icloud.con': 'icloud.com',
  'iclou.com': 'icloud.com',
  // generic provider + bad TLD
  'live.con': 'live.com',
  'aol.con': 'aol.com',
};

/** A local part that is a generic test alias (test2, foo, asdf...). */
const EMAIL_TEST_ALIAS_RE = /^(test|asdf|qwerty|foo|bar|abc|demo|sample|temp|throwaway|aaa|bbb|xxx)\d*$/i;

const EMAIL_BASICS_REJECTION_CODES = ['INVALID_FORMAT', 'TYPO_DOMAIN', 'TEST_ALIAS'] as const;
export type EmailBasicsRejectionCode = (typeof EMAIL_BASICS_REJECTION_CODES)[number];

/**
 * Every `reason` of a Convex `EMAIL_REJECTED` error: the `checkEmailBasics`
 * codes plus the checks only Convex runs (convex/lib/emailValidation.ts).
 */
export const EMAIL_REJECTION_CODES = [
  ...EMAIL_BASICS_REJECTION_CODES,
  'DISPOSABLE_PROVIDER',
  'GIBBERISH_LOCAL',
] as const;
export type EmailRejectionCode = (typeof EMAIL_REJECTION_CODES)[number];

export type EmailBasicsResult =
  { ok: true; local: string; domain: string } | { ok: false; code: EmailBasicsRejectionCode; suggestion?: string };

/**
 * The email checks the form and Convex share, in order: format, typo domain,
 * test alias, on the trimmed, lowercased address. Both validators run this
 * first (src/lib/email/validation.ts, convex/lib/emailValidation.ts), so they
 * cannot disagree on these codes; Convex then checks `local` and `domain` for
 * disposable providers and gibberish.
 */
export function checkEmailBasics(email: string): EmailBasicsResult {
  const address = email.trim().toLowerCase();
  if (!EMAIL_REGEX.test(address)) return { ok: false, code: 'INVALID_FORMAT' };

  // EMAIL_REGEX admits exactly one '@'.
  const at = address.indexOf('@');
  const local = address.slice(0, at);
  const domain = address.slice(at + 1);

  const typoFix = EMAIL_TYPO_DOMAINS[domain];
  if (typoFix) return { ok: false, code: 'TYPO_DOMAIN', suggestion: `${local}@${typoFix}` };
  if (EMAIL_TEST_ALIAS_RE.test(local)) return { ok: false, code: 'TEST_ALIAS' };
  return { ok: true, local, domain };
}

// Length caps of the public `/api/*` forms and error reports, shared with the
// bridge-gated Convex mutations behind them.
export const EMAIL_MAX_LENGTH = 254;

export const ENTERPRISE_LEAD_LIMITS = {
  companyName: 200,
  contactName: 200,
  email: EMAIL_MAX_LENGTH,
  teamSize: 50,
  message: 5000,
} as const;

export const FEEDBACK_LIMITS = { message: 2000, pageUrl: 2000, analysisId: 100 } as const;

export const ERROR_LOG_LIMITS = { message: 2000, stack: 5000 } as const;
