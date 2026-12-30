import { v } from 'convex/values';
import { query, mutation } from './_generated/server';
import type { MutationCtx } from './_generated/server';
import { requireAdmin } from './lib/authHelpers';
import { SETTINGS, assertSettingValue, isSettingKey, readSetting, type SettingKey } from './lib/settingsRegistry';

/** Every registered setting with the value its readers see (the stored one when valid, else the default). */
export const getAll = query({
  args: {},
  handler: async (ctx) => {
    await requireAdmin(ctx);
    const result: Record<string, unknown> = {};
    for (const key of Object.keys(SETTINGS) as SettingKey[]) {
      result[key] = await readSetting(ctx, key);
    }
    return result;
  },
});

async function upsert(ctx: MutationCtx, key: string, value: unknown, now: number) {
  const existing = await ctx.db
    .query('settings')
    .withIndex('by_key', (q) => q.eq('key', key))
    .first();
  if (existing) {
    await ctx.db.patch(existing._id, { value, updatedAt: now });
  } else {
    await ctx.db.insert('settings', { key, value, updatedAt: now });
  }
}

export const set = mutation({
  args: { key: v.string(), value: v.any() },
  handler: async (ctx, { key, value }) => {
    await requireAdmin(ctx);
    assertSettingValue(key, value);
    await upsert(ctx, key, value, Date.now());
  },
});

export const setMultiple = mutation({
  args: { settings: v.array(v.object({ key: v.string(), value: v.any() })) },
  handler: async (ctx, { settings }) => {
    await requireAdmin(ctx);
    const now = Date.now();
    for (const { key, value } of settings) {
      assertSettingValue(key, value);
      await upsert(ctx, key, value, now);
    }
  },
});

export const reset = mutation({
  args: { key: v.string() },
  handler: async (ctx, { key }) => {
    await requireAdmin(ctx);
    if (!isSettingKey(key)) throw new Error(`Unknown setting: ${key}`);
    const existing = await ctx.db
      .query('settings')
      .withIndex('by_key', (q) => q.eq('key', key))
      .first();
    if (existing) {
      await ctx.db.delete(existing._id);
    }
  },
});
