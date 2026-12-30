import { mutation, query } from './_generated/server';
import { ConvexError, v } from 'convex/values';
import { requireAdmin } from './lib/authHelpers';
import { requireBridgeSecret } from './lib/bridgeAuth';
import { validateEmail } from './lib/emailValidation';
import { normalizeEmail } from './lib/utils';
import { ENTERPRISE_LEAD_LIMITS } from '../src/lib/constants/validation';

/**
 * Persist an enterprise lead. Server-bridge only (via /api/enterprise-lead,
 * which applies the IP rate limit): a direct browser call could flood the
 * table with unvalidated rows.
 */
export const submit = mutation({
  args: {
    bridgeSecret: v.optional(v.string()),
    companyName: v.string(),
    contactName: v.string(),
    email: v.string(),
    teamSize: v.string(),
    message: v.optional(v.string()),
  },
  handler: async (ctx, { bridgeSecret, ...args }) => {
    requireBridgeSecret(bridgeSecret);

    const fields = {
      companyName: args.companyName.trim(),
      contactName: args.contactName.trim(),
      email: normalizeEmail(args.email),
      teamSize: args.teamSize.trim(),
      message: args.message?.trim() || undefined,
    };
    for (const [key, max] of Object.entries(ENTERPRISE_LEAD_LIMITS) as Array<
      [keyof typeof ENTERPRISE_LEAD_LIMITS, number]
    >) {
      const value = fields[key];
      if (key !== 'message' && !value) throw new ConvexError({ code: 'MISSING_FIELD', field: key });
      if (value && value.length > max) throw new ConvexError({ code: 'FIELD_TOO_LONG', field: key });
    }
    const emailCheck = validateEmail(fields.email);
    if (!emailCheck.ok) throw new ConvexError({ code: 'EMAIL_REJECTED', reason: emailCheck.code });

    return await ctx.db.insert('enterpriseLeads', {
      ...fields,
      status: 'new',
      createdAt: Date.now(),
    });
  },
});

export const list = query({
  args: {},
  handler: async (ctx) => {
    await requireAdmin(ctx);
    return await ctx.db.query('enterpriseLeads').withIndex('by_created').order('desc').collect();
  },
});

export const deleteLead = mutation({
  args: { id: v.id('enterpriseLeads') },
  handler: async (ctx, { id }) => {
    await requireAdmin(ctx);
    await ctx.db.delete(id);
  },
});

export const updateStatus = mutation({
  args: {
    id: v.id('enterpriseLeads'),
    status: v.union(v.literal('new'), v.literal('contacted'), v.literal('closed')),
  },
  handler: async (ctx, { id, status }) => {
    await requireAdmin(ctx);
    await ctx.db.patch(id, { status });
  },
});
