import { getAuthUserId } from '../auth';
import { ConvexError } from 'convex/values';
import type { MutationCtx, QueryCtx } from '../_generated/server';
import type { Id } from '../_generated/dataModel';

/**
 * Get the authenticated user's ID, or throw if not logged in.
 * Use in mutations/queries that require authentication.
 */
export async function requireAuthenticatedUser(ctx: MutationCtx | QueryCtx): Promise<Id<'users'>> {
  const userId = await getAuthUserId(ctx);
  if (!userId) {
    throw new ConvexError('Not authenticated');
  }
  return userId;
}

/**
 * Require the caller to be an authenticated admin.
 * Throws if not logged in or if the user lacks isAdmin flag.
 */
export async function requireAdmin(ctx: MutationCtx | QueryCtx): Promise<Id<'users'>> {
  const userId = await getAuthUserId(ctx);
  if (!userId) {
    throw new ConvexError('Not authenticated');
  }

  const user = await ctx.db.get(userId);
  if (!user?.isAdmin) {
    throw new ConvexError('Not authorized');
  }

  return userId;
}
