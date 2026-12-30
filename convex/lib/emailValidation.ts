/**
 * Email validation for Convex mutations. Rejects, in this order:
 * - INVALID_FORMAT: fails RFC-5322-ish regex
 * - TYPO_DOMAIN: obvious provider typos (gmail.con → gmail.com)
 * - TEST_ALIAS: local part is a generic test alias (test2, foo, asdf...)
 * - DISPOSABLE_PROVIDER: temp/throwaway mail services (exact or base-name match)
 * - GIBBERISH_LOCAL: local part looks like keyboard mash (random character runs)
 *
 * The first three are `checkEmailBasics` from src/lib/constants/validation.ts,
 * the same check the form runs; this module adds the disposable and gibberish checks.
 * Every code must be in `EMAIL_REJECTION_CODES` there: the sign-up form reads the
 * `EMAIL_REJECTED` reason from that list.
 */
import { disposableEmailBlocklistSet } from 'disposable-email-domains-js';
import gibberishDetective from 'gibberish-detective';
import { checkEmailBasics, type EmailRejectionCode } from '../../src/lib/constants/validation';

export type EmailValidationResult = { ok: true } | { ok: false; code: EmailRejectionCode; suggestion?: string };

const DISPOSABLE_SET = disposableEmailBlocklistSet();

// Base name of a domain = everything except the final TLD label. "jbsze.com" → "jbsze",
// "mail.tempsite.io" → "mail.tempsite". Catches throwaway operators that register the same
// name under multiple TLDs (e.g. jbsze.com, jbsze.ne, jbsze.org).
function baseName(domain: string): string {
  const i = domain.lastIndexOf('.');
  return i === -1 ? domain : domain.slice(0, i);
}

// Only keep single-label bases of length >= 5. Multi-label bases (subdomains) and short
// bases like "mail", "free", "info" would match too many legitimate domains.
const DISPOSABLE_BASE_NAMES = new Set(
  Array.from(DISPOSABLE_SET)
    .map(baseName)
    .filter((b) => b.length >= 5 && !b.includes('.')),
);

const gibberish = gibberishDetective();

// Trusted mail providers — well-known free and corporate mailbox hosts. Gibberish-detection
// is English-trained and mis-flags Spanish names (pablogarcia, claudiayglesias...), so we only
// run it against domains OUTSIDE this list. A throwaway operator like jbsze.ne is not here
// and therefore still gets checked.
const TRUSTED_PROVIDER_DOMAINS = new Set([
  'gmail.com',
  'googlemail.com',
  'hotmail.com',
  'hotmail.es',
  'hotmail.co.uk',
  'outlook.com',
  'outlook.es',
  'live.com',
  'live.es',
  'msn.com',
  'yahoo.com',
  'yahoo.es',
  'yahoo.co.uk',
  'ymail.com',
  'icloud.com',
  'me.com',
  'mac.com',
  'aol.com',
  'protonmail.com',
  'proton.me',
  'pm.me',
  'fastmail.com',
  'zoho.com',
  'yandex.com',
  'yandex.ru',
  'gmx.com',
  'gmx.de',
  'gmx.net',
  'gmx.es',
  'web.de',
  't-online.de',
  'tutanota.com',
  'tuta.io',
  'mail.ru',
  // Sign in with Apple "Hide My Email": random local parts that forward to a real inbox.
  'privaterelay.appleid.com',
]);

// Split local part on non-letter runs, then require every alphabetic run of 8+ chars to look
// like gibberish. We combine two signals because the markov model is English-trained and
// mis-flags Spanish surnames (vazquezmoldes, saglimba):
//   1. gibberish-detective markov score (catches keyboard mash)
//   2. vowel ratio < 0.25 (real names and words are ~0.35-0.50; keyboard mash is typically <0.25)
// Both must fire to reject. Real composite locals like "alejandro.diez.crespo" split into
// short parts and pass automatically.
function isLowVowelRun(run: string): boolean {
  const vowels = run.match(/[aeiou]/gi)?.length ?? 0;
  return vowels / run.length < 0.25;
}

function isGibberishLocal(local: string): boolean {
  const runs = local.split(/[^a-z]+/i).filter((r) => r.length >= 8);
  if (runs.length === 0) return false;
  return runs.every((r) => gibberish.detect(r) && isLowVowelRun(r));
}

export function validateEmail(email: string): EmailValidationResult {
  const basics = checkEmailBasics(email);
  if (!basics.ok) return basics;
  const { local, domain } = basics;

  if (DISPOSABLE_SET.has(domain)) return { ok: false, code: 'DISPOSABLE_PROVIDER' };
  if (DISPOSABLE_BASE_NAMES.has(baseName(domain))) {
    return { ok: false, code: 'DISPOSABLE_PROVIDER' };
  }

  if (!TRUSTED_PROVIDER_DOMAINS.has(domain) && isGibberishLocal(local)) {
    return { ok: false, code: 'GIBBERISH_LOCAL' };
  }

  return { ok: true };
}
