import { isAppClosed } from '../../../src/lib/app-closed/flag';
import { normalizeEmail } from '../utils';

/**
 * The daily offers feature gate. It fails closed:
 *
 * - `DAILY_OFFERS_ENABLED` must be the exact string `true`; anything else
 *   (unset included) hides the feature and skips the daily jobs.
 * - `DAILY_OFFERS_ALLOWLIST` (optional, comma-separated emails) limits it to
 *   those accounts, so a beta only reaches testers.
 */
type Env = Record<string, string | undefined>;

export function dailyOffersEnabled(env: Env = process.env): boolean {
  return env.DAILY_OFFERS_ENABLED === 'true' && !isAppClosed();
}

export function canUseDailyOffers(email: string | undefined | null, env: Env = process.env): boolean {
  if (!dailyOffersEnabled(env)) return false;
  const raw = env.DAILY_OFFERS_ALLOWLIST?.trim();
  if (!raw) return true;
  if (!email) return false;
  const allowed = raw.split(',').map(normalizeEmail).filter(Boolean);
  return allowed.includes(normalizeEmail(email));
}

/** The product's calendar day (Europe/Madrid) as YYYY-MM-DD. */
export function madridDay(ts: number): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Europe/Madrid',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date(ts));
}
