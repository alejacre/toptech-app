import { internalMutation, internalQuery } from './_generated/server';
import { v } from 'convex/values';
import { isAccountBlocked, loadUserLimits } from './lib/aiAdmission';
import { consumeUserWindow } from './lib/userWindowCounter';

/**
 * Data layer for the TTS cache (#4). The synthesis itself runs in a Node
 * action (tts.ts) which has no ctx.db, so it reads/writes the cache through
 * these internal functions.
 */

export const getByHash = internalQuery({
  args: { hash: v.string() },
  handler: async (ctx, { hash }) => {
    const row = await ctx.db
      .query('ttsCache')
      .withIndex('by_hash', (q) => q.eq('hash', hash))
      .first();
    return row ?? null;
  },
});

export const insertCacheEntry = internalMutation({
  args: {
    hash: v.string(),
    audioStorageId: v.id('_storage'),
    locale: v.string(),
    voice: v.string(),
  },
  returns: v.object({
    cacheId: v.id('ttsCache'),
    audioStorageId: v.id('_storage'),
  }),
  handler: async (ctx, args) => {
    // Guard against a race where two synth calls insert the same hash: if one
    // already landed, drop this duplicate's blob and keep the existing entry.
    const existing = await ctx.db
      .query('ttsCache')
      .withIndex('by_hash', (q) => q.eq('hash', args.hash))
      .first();
    if (existing) {
      const existingUrl = await ctx.storage.getUrl(existing.audioStorageId);
      if (!existingUrl) {
        // The metadata survived but its blob did not. Replace the broken
        // pointer with the newly synthesized blob so this hash self-heals.
        await ctx.db.patch(existing._id, {
          audioStorageId: args.audioStorageId,
          locale: args.locale,
          voice: args.voice,
          createdAt: Date.now(),
        });
        return { cacheId: existing._id, audioStorageId: args.audioStorageId };
      }
      if (existing.audioStorageId !== args.audioStorageId) {
        await ctx.storage.delete(args.audioStorageId);
      }
      return { cacheId: existing._id, audioStorageId: existing.audioStorageId };
    }
    const cacheId = await ctx.db.insert('ttsCache', { ...args, createdAt: Date.now() });
    return { cacheId, audioStorageId: args.audioStorageId };
  },
});

/** Per-user daily cap on actual OpenAI TTS calls (#4 cost guard). */
const TTS_DAILY_LIMIT = 100;
const DAY_MS = 24 * 60 * 60 * 1000;
const TTS_ENDPOINT = 'tts:synthesize';

/**
 * Record one TTS synthesis (cache miss → real OpenAI call) and enforce a
 * per-user daily cap on the shared per-user window counter. Returns
 * { allowed } so the action aborts before paying for OpenAI when the cap is
 * exceeded. A blocked account gets no paid AI call, as in every other entry
 * point, and opens no counter.
 */
export const recordAndCheckTtsUsage = internalMutation({
  args: { userId: v.id('users') },
  handler: async (ctx, { userId }): Promise<{ allowed: boolean }> => {
    if (isAccountBlocked(await loadUserLimits(ctx.db, userId))) return { allowed: false };
    const allowed = await consumeUserWindow(ctx, {
      key: userId.toString(),
      endpoint: TTS_ENDPOINT,
      amount: 1,
      limit: TTS_DAILY_LIMIT,
      windowMs: DAY_MS,
    });
    return { allowed };
  },
});
