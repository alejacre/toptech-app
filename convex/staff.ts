import { v } from 'convex/values';
import { query, mutation } from './_generated/server';
import { requireAdmin } from './lib/authHelpers';

/** Admin panel and admin MCP only; nothing public reads the testimonials. */
export const list = query({
  args: {},
  handler: async (ctx) => {
    await requireAdmin(ctx);
    return await ctx.db.query('staff').withIndex('by_order').collect();
  },
});

export const create = mutation({
  args: {
    quote: v.string(),
    name: v.string(),
    role: v.string(),
    company: v.optional(v.string()),
    image: v.optional(v.string()),
    isActive: v.boolean(),
  },
  handler: async (ctx, args) => {
    await requireAdmin(ctx);
    const last = await ctx.db.query('staff').withIndex('by_order').order('desc').first();
    const maxOrder = last ? last.order : -1;

    return await ctx.db.insert('staff', {
      ...args,
      order: maxOrder + 1,
      createdAt: Date.now(),
      updatedAt: Date.now(),
    });
  },
});

export const update = mutation({
  args: {
    id: v.id('staff'),
    quote: v.optional(v.string()),
    name: v.optional(v.string()),
    role: v.optional(v.string()),
    /** `null` clears it; left out keeps it. */
    company: v.optional(v.union(v.null(), v.string())),
    /** `null` clears it; left out keeps it. */
    image: v.optional(v.union(v.null(), v.string())),
    isActive: v.optional(v.boolean()),
  },
  handler: async (ctx, { id, ...updates }) => {
    await requireAdmin(ctx);
    // A patch with `undefined` removes the field.
    const patch = Object.fromEntries(
      Object.entries(updates)
        .filter(([, value]) => value !== undefined)
        .map(([key, value]) => [key, value ?? undefined]),
    );
    await ctx.db.patch(id, { ...patch, updatedAt: Date.now() });
  },
});

export const remove = mutation({
  args: { id: v.id('staff') },
  handler: async (ctx, { id }) => {
    await requireAdmin(ctx);
    await ctx.db.delete(id);
  },
});

export const reorder = mutation({
  args: { ids: v.array(v.id('staff')) },
  handler: async (ctx, { ids }) => {
    await requireAdmin(ctx);

    const uniqueIds = new Set(ids.map((id) => id.toString()));
    if (uniqueIds.size !== ids.length) {
      throw new Error('Staff reorder contains duplicate ids');
    }

    const all = await ctx.db.query('staff').collect();
    if (all.length !== ids.length || all.some((entry) => !uniqueIds.has(entry._id.toString()))) {
      throw new Error('Staff reorder must include every current testimonial exactly once');
    }

    for (let i = 0; i < ids.length; i++) {
      await ctx.db.patch(ids[i], { order: i, updatedAt: Date.now() });
    }
  },
});
