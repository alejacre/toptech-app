/**
 * The sign-up this browser started, kept until PostHog may record
 * `signup_completed` (analytics consent can come long after the account).
 * Written as `{ method, at }` when a sign-up starts; One Tap writes it on every
 * Google login too, so it only counts for an account created after it.
 */
const SIGNUP_PENDING_KEY = 'toptech-signup-method';
/** A sign-up left pending longer than this is forgotten. */
const SIGNUP_PENDING_MAX_AGE_MS = 24 * 60 * 60 * 1000;
/** An account this new is a sign-up even without a marker (Google from the login page). */
const UNMARKED_SIGNUP_MS = 2 * 60 * 1000;
/** A password account is created by the sign-up call just before the marker is written. */
const ACCOUNT_BEFORE_MARKER_MS = 10 * 60 * 1000;

interface PendingSignup {
  method: string;
  at: number;
}

export function markSignupPending(method: string, now = Date.now()): void {
  try {
    window.localStorage.setItem(SIGNUP_PENDING_KEY, JSON.stringify({ method, at: now } satisfies PendingSignup));
  } catch {
    // Storage full or blocked: the sign-up is simply not attributed.
  }
}

function readPendingSignup(): PendingSignup | null {
  try {
    const parsed: unknown = JSON.parse(window.localStorage.getItem(SIGNUP_PENDING_KEY) ?? 'null');
    if (!parsed || typeof parsed !== 'object') return null;
    const { method, at } = parsed as Partial<PendingSignup>;
    return typeof method === 'string' && typeof at === 'number' ? { method, at } : null;
  } catch {
    return null;
  }
}

/**
 * How the account made at `accountCreatedAt` signed up, or null when it is not
 * a sign-up from this browser. A marker counts for a day and only for an
 * account created after it (One Tap marks logins too); without one, an account
 * under two minutes old is a sign-up of method `unknown`. Consumes the marker.
 */
export function takePendingSignup(accountCreatedAt: number, now = Date.now()): string | null {
  const pending = readPendingSignup();
  try {
    window.localStorage.removeItem(SIGNUP_PENDING_KEY);
  } catch {
    // Nothing to forget when storage is blocked.
  }
  const marked =
    pending !== null &&
    now - pending.at <= SIGNUP_PENDING_MAX_AGE_MS &&
    accountCreatedAt >= pending.at - ACCOUNT_BEFORE_MARKER_MS;
  if (marked) return pending.method;
  return now - accountCreatedAt < UNMARKED_SIGNUP_MS ? 'unknown' : null;
}
