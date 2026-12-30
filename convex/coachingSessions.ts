import { mutation, query } from './_generated/server';
import { ConvexError, v } from 'convex/values';
import { getAuthUserId } from './auth';
import { requireAuthenticatedUser } from './lib/authHelpers';

/**
 * Coaching ended on 24/11/2026. These stubs only keep tabs opened on the
 * previous frontend from crashing until they reload: `getMine` answers "no
 * sessions" (null, as for a signed-out user) and `request` refuses. Nothing
 * reads or writes `coachingSessionRequests` here.
 */
export const getMine = query({
  args: {},
  returns: v.null(),
  handler: async (ctx) => {
    // The old query's own gate; nobody has sessions any more, signed in or not.
    await getAuthUserId(ctx);
    return null;
  },
});

export const request = mutation({
  args: {},
  returns: v.null(),
  handler: async (ctx) => {
    await requireAuthenticatedUser(ctx);
    throw new ConvexError('Las sesiones ya no están disponibles');
  },
});
