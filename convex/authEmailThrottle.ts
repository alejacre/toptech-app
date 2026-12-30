import { internalMutation } from './_generated/server';
import { v } from 'convex/values';
import { canonicalEmail } from './lib/utils';
import { consumeUserWindow } from './lib/userWindowCounter';
import { sha256Hex } from './lib/hash';

/** Sign-up verification and password-reset emails per inbox per hour. */
const AUTH_EMAILS_PER_HOUR = 3;
const ONE_HOUR_MS = 60 * 60 * 1000;

const DOT_INSENSITIVE_DOMAINS = new Set(['gmail.com', 'googlemail.com']);

/**
 * The inbox a send lands in, for budgeting only: the canonical address with
 * Gmail's ignored dots removed and googlemail.com folded into gmail.com, so
 * dot variants cannot multiply one inbox's budget. Account identity keeps
 * using `canonicalEmail`, which leaves dots alone.
 */
export function throttleInboxKey(email: string): string {
  const canonical = canonicalEmail(email);
  const at = canonical.lastIndexOf('@');
  if (at < 0) return canonical;
  const domain = canonical.slice(at + 1);
  if (!DOT_INSENSITIVE_DOMAINS.has(domain)) return canonical;
  return `${canonical.slice(0, at).replaceAll('.', '')}@gmail.com`;
}

/**
 * Called by the auth email callbacks before every Resend call. Keyed by the
 * inbox (`throttleInboxKey`: case, +tags and Gmail dots folded) and hashed, so the shared
 * `ipRateLimits` table never holds a plain address. Refused sends are not
 * counted. The per-IP limit lives in the Next.js auth proxy (`src/proxy.ts`).
 */
export const consume = internalMutation({
  args: { email: v.string(), kind: v.union(v.literal('verify'), v.literal('reset')) },
  returns: v.boolean(),
  handler: async (ctx, { email, kind }) => {
    const key = `authEmail:${await sha256Hex(throttleInboxKey(email))}`;
    return consumeUserWindow(ctx, {
      key,
      endpoint: `auth:${kind}`,
      amount: 1,
      limit: AUTH_EMAILS_PER_HOUR,
      windowMs: ONE_HOUR_MS,
    });
  },
});
