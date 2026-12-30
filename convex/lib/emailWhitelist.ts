import type { MutationCtx, QueryCtx } from '../_generated/server';
import { canonicalEmail } from './utils';

/**
 * Admin-seeded allowlist. Whitelisted inboxes bypass email-quality checks at
 * sign-up and every feature quota. Keyed by canonical email (sub-addresses
 * collapse), so callers can pass the raw address.
 */
export async function isEmailWhitelisted(ctx: Pick<QueryCtx | MutationCtx, 'db'>, email: string): Promise<boolean> {
  const entry = await ctx.db
    .query('whitelistedEmails')
    .withIndex('by_email', (q) => q.eq('email', canonicalEmail(email)))
    .first();
  return entry !== null;
}
