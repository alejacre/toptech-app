import { internalMutation } from './_generated/server';
import { v } from 'convex/values';
import { consumeUserWindow } from './lib/userWindowCounter';

/** Sessions one Apple identity may open per hour through native Sign in with Apple. */
export const APPLE_SIGN_INS_PER_HOUR = 20;
const ONE_HOUR_MS = 60 * 60 * 1000;

/**
 * Spends one native Apple sign-in from the identity's hourly budget. A
 * captured identity token and its nonce stay usable until the token expires,
 * so this caps the sessions they can open meanwhile. Keyed by a hash of the
 * Apple `sub` (computed by the caller) on the shared `ipRateLimits` table,
 * which the existing cleanup cron empties. Refused attempts are not counted.
 */
export const consumeAttempt = internalMutation({
  args: { subHash: v.string() },
  returns: v.boolean(),
  handler: async (ctx, { subHash }) =>
    consumeUserWindow(ctx, {
      key: `appleSignIn:${subHash}`,
      endpoint: 'auth:apple',
      amount: 1,
      limit: APPLE_SIGN_INS_PER_HOUR,
      windowMs: ONE_HOUR_MS,
    }),
});

/**
 * Apple sends the person's name only on the first authorization. A returning
 * Apple sign-in that carries it fills the user's name when it is still empty;
 * a name already on the account is never replaced.
 */
export const fillMissingName = internalMutation({
  args: { userId: v.id('users'), name: v.string() },
  returns: v.null(),
  handler: async (ctx, { userId, name }) => {
    const user = await ctx.db.get(userId);
    if (user && !user.name) await ctx.db.patch(userId, { name });
    return null;
  },
});
