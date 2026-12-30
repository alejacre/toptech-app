import { mutation } from './_generated/server';
import { v } from 'convex/values';
import { canonicalEmail } from './lib/utils';
import { requireAdmin } from './lib/authHelpers';

/**
 * Add an email to the whitelist.
 * Stored in canonical form so sub-addresses share one entry.
 */
export const add = mutation({
  args: {
    email: v.string(),
    note: v.optional(v.string()),
  },
  handler: async (ctx, { email, note }) => {
    await requireAdmin(ctx);
    const normalizedEmail = canonicalEmail(email);

    // Check if already exists
    const existing = await ctx.db
      .query('whitelistedEmails')
      .withIndex('by_email', (q) => q.eq('email', normalizedEmail))
      .first();

    if (existing) {
      return { id: existing._id, email: normalizedEmail, alreadyExisted: true };
    }

    const id = await ctx.db.insert('whitelistedEmails', {
      email: normalizedEmail,
      addedAt: Date.now(),
      note,
    });

    return { id, email: normalizedEmail, alreadyExisted: false };
  },
});
