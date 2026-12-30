import { query, internalMutation } from './_generated/server';
import { v } from 'convex/values';
import { requireAdmin } from './lib/authHelpers';
import { internal } from './_generated/api';
import { insertAuditRow } from './lib/mcpAudit';

const CLEANUP_BATCH_SIZE = 500;

/**
 * Audit trail for MCP calls. Next.js writes through `record`; B2B student reads
 * write in their own transaction (convex/b2bMcp.ts). Both go through
 * lib/mcpAudit.insertAuditRow. `list` is admin-only.
 */

export const record = internalMutation({
  args: {
    tool: v.string(),
    role: v.string(),
    userId: v.optional(v.id('users')),
    argsSummary: v.string(),
    isError: v.boolean(),
  },
  returns: v.id('mcpAuditLog'),
  handler: async (ctx, args) => {
    return await insertAuditRow(ctx, args);
  },
});

/**
 * Flip an audit row to isError after its operation failed. The row itself is
 * written before the operation runs (see runTool in src/lib/mcp/tool-helpers.ts),
 * so a failure here leaves the invocation trace intact with isError=false.
 */
export const markError = internalMutation({
  args: { auditId: v.id('mcpAuditLog') },
  returns: v.null(),
  handler: async (ctx, { auditId }) => {
    await ctx.db.patch(auditId, { isError: true });
    return null;
  },
});

export const list = query({
  args: {
    tool: v.optional(v.string()),
    limit: v.optional(v.number()),
  },
  handler: async (ctx, { tool, limit = 50 }) => {
    await requireAdmin(ctx);
    const bounded = Math.min(Math.max(1, limit), 200);
    const rows = tool
      ? await ctx.db
          .query('mcpAuditLog')
          .withIndex('by_tool', (q) => q.eq('tool', tool))
          .order('desc')
          .take(bounded)
      : await ctx.db.query('mcpAuditLog').withIndex('by_at').order('desc').take(bounded);
    return rows;
  },
});

/** Retention sweep: drop audit rows older than 180 days and drain any backlog. */
export const cleanupOld = internalMutation({
  args: {},
  returns: v.number(),
  handler: async (ctx) => {
    const cutoff = Date.now() - 180 * 24 * 60 * 60 * 1000;
    const old = await ctx.db
      .query('mcpAuditLog')
      .withIndex('by_at', (q) => q.lt('at', cutoff))
      .take(CLEANUP_BATCH_SIZE);
    for (const row of old) await ctx.db.delete(row._id);
    if (old.length === CLEANUP_BATCH_SIZE) {
      await ctx.scheduler.runAfter(0, internal.mcpAudit.cleanupOld, {});
    }
    return old.length;
  },
});
