import { randomBytes } from 'crypto';

/**
 * Static staff MCP keys. A key is `ttmcp_<YYYYMMDD>_<secret>`:
 * the date is the UTC issue day and the key stops working
 * STATIC_KEY_MAX_AGE_DAYS later. The date cannot be pushed into the future to
 * extend a key's life (a future date is refused), and it is covered by the
 * same constant-time comparison as the secret, so editing it breaks the match.
 *
 * Keys issued before this format existed ("legacy", any other shape) stopped
 * working at LEGACY_STATIC_KEY_SUNSET.
 */
const STATIC_KEY_MAX_AGE_DAYS = 90;
const LEGACY_STATIC_KEY_SUNSET = new Date('2026-12-01T00:00:00Z');

const DAY_MS = 24 * 60 * 60 * 1000;
/** Clock skew tolerated between the machine that minted the key and Vercel. */
const FUTURE_SKEW_MS = DAY_MS;
const KEY_PATTERN = /^ttmcp_(\d{4})(\d{2})(\d{2})_[A-Za-z0-9_-]{43}$/;

export type StaticKeyStatus =
  | { kind: 'unset'; usable: false }
  | { kind: 'legacy'; usable: boolean; expiresAt: string }
  | { kind: 'dated'; usable: boolean; issuedOn: string; expiresAt: string }
  | { kind: 'invalid'; usable: false };

function formatDay(date: Date): string {
  return date.toISOString().slice(0, 10).replaceAll('-', '');
}

/** Mint a new key issued on `now` (32 random bytes, base64url). */
export function generateStaticKey(now: Date = new Date()): string {
  return `ttmcp_${formatDay(now)}_${randomBytes(32).toString('base64url')}`;
}

/** Whether a configured key is usable at `now`, and until when. */
export function staticKeyStatus(key: string | undefined, now: Date = new Date()): StaticKeyStatus {
  if (!key) return { kind: 'unset', usable: false };

  if (!key.startsWith('ttmcp_')) {
    return {
      kind: 'legacy',
      usable: now.getTime() < LEGACY_STATIC_KEY_SUNSET.getTime(),
      expiresAt: LEGACY_STATIC_KEY_SUNSET.toISOString(),
    };
  }

  const match = KEY_PATTERN.exec(key);
  if (!match) return { kind: 'invalid', usable: false };
  const [, year, month, day] = match;
  const issued = new Date(Date.UTC(Number(year), Number(month) - 1, Number(day)));
  if (formatDay(issued) !== `${year}${month}${day}`) return { kind: 'invalid', usable: false };

  const expires = new Date(issued.getTime() + STATIC_KEY_MAX_AGE_DAYS * DAY_MS);
  const notFromTheFuture = issued.getTime() <= now.getTime() + FUTURE_SKEW_MS;
  return {
    kind: 'dated',
    usable: notFromTheFuture && now.getTime() < expires.getTime(),
    issuedOn: issued.toISOString().slice(0, 10),
    expiresAt: expires.toISOString(),
  };
}
