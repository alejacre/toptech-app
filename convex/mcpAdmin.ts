import { query } from './_generated/server';
import { v } from 'convex/values';
import { requireAdmin } from './lib/authHelpers';

/**
 * Admin queries specifically built for MCP tools that don't map to existing fns.
 */

/**
 * Unified user lookup: search by email (substring), name, or Stripe customer id.
 * Returns up to `limit` (default 10) matching users with their billing state.
 */
export const findUser = query({
  args: {
    query: v.string(),
    limit: v.optional(v.number()),
  },
  handler: async (ctx, { query: q, limit = 10 }) => {
    await requireAdmin(ctx);
    const bounded = Math.min(Math.max(1, limit), 50);
    const needle = q.toLowerCase().trim();
    if (!needle) return [];

    // Strategy: check by email index first (exact), then fall back to a bounded
    // scan for partial/name matches. Stripe customer id uses stripeCustomers table.
    const exactByEmail = await ctx.db
      .query('users')
      .withIndex('email', (qb) => qb.eq('email', needle))
      .first();

    if (exactByEmail) return [formatUser(exactByEmail)];

    // Stripe customer id lookup (cus_...).
    if (needle.startsWith('cus_')) {
      const sc = await ctx.db
        .query('stripeCustomers')
        .withIndex('by_stripeCustomerId', (qb) => qb.eq('stripeCustomerId', needle))
        .first();
      if (sc) {
        const user = await ctx.db.get(sc.userId);
        if (user) return [formatUser(user)];
      }
      return [];
    }

    // Partial scan (newest 2000 users, filter by email/name substring).
    const users = await ctx.db.query('users').order('desc').take(2000);
    const matches = users
      .filter(
        (u) => (u.email && u.email.toLowerCase().includes(needle)) || (u.name && u.name.toLowerCase().includes(needle)),
      )
      .slice(0, bounded);

    return matches.map(formatUser);
  },
});

function formatUser(u: {
  _id: unknown;
  email?: string;
  name?: string;
  isAdmin?: boolean;
  isTester?: boolean;
  mcpRole?: string;
  createdAt?: number;
}) {
  return {
    id: u._id,
    email: u.email ?? '',
    name: u.name,
    isAdmin: u.isAdmin ?? false,
    isTester: u.isTester ?? false,
    mcpRole: u.mcpRole,
    createdAt: u.createdAt,
  };
}

/**
 * List AI jobs by status (for admin troubleshooting stuck/failed jobs).
 */
export const listAiJobs = query({
  args: {
    status: v.optional(
      v.union(v.literal('pending'), v.literal('processing'), v.literal('completed'), v.literal('failed')),
    ),
    limit: v.optional(v.number()),
  },
  handler: async (ctx, { status, limit = 20 }) => {
    await requireAdmin(ctx);
    const bounded = Math.min(Math.max(1, limit), 100);
    const jobs = status
      ? await ctx.db
          .query('aiJobs')
          .withIndex('by_status_created', (q) => q.eq('status', status))
          .order('desc')
          .take(bounded)
      : await ctx.db.query('aiJobs').order('desc').take(bounded);
    return jobs.map((j) => ({
      id: j._id,
      type: j.type,
      status: j.status,
      model: j.model,
      error: j.error,
      createdAt: j.createdAt,
      completedAt: j.completedAt,
      userId: j.userId,
    }));
  },
});
