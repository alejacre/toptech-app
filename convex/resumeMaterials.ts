import { mutation, query } from './_generated/server';
import { v, ConvexError } from 'convex/values';
import { getAuthUserId } from '@convex-dev/auth/server';
import { requireAuthenticatedUser } from './lib/authHelpers';
import { RESUME_MATERIAL_LIMITS as L, resumeMaterialFormatValidator } from './lib/resumeDocumentValidators';

/**
 * "Mi material": the person's own documents (old CVs, project write-ups,
 * READMEs, notes) kept as text so the CV assists can draw real facts from
 * them. Internet-reachable like every public function: each one derives the
 * caller from auth and only ever touches their rows. Free; no quota.
 */

const PREVIEW_CHARS = 160;

export const listMine = query({
  args: {},
  handler: async (ctx) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) return [];
    const rows = await ctx.db
      .query('resumeMaterials')
      .withIndex('by_user', (q) => q.eq('userId', userId))
      .take(L.items);
    return rows
      .sort((a, b) => b.createdAt - a.createdAt)
      .map((row) => ({
        id: row._id,
        title: row.title,
        format: row.format,
        chars: row.chars,
        preview: row.text.replace(/\s+/g, ' ').trim().slice(0, PREVIEW_CHARS),
        createdAt: row.createdAt,
      }));
  },
});

/** Full text for the server-side assist routes, which pick the relevant excerpts. Owner-only. */
export const textsForAssist = query({
  args: {},
  handler: async (ctx) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) return [];
    const rows = await ctx.db
      .query('resumeMaterials')
      .withIndex('by_user', (q) => q.eq('userId', userId))
      .take(L.items);
    return rows.map((row) => ({ title: row.title, text: row.text }));
  },
});

export const add = mutation({
  args: { title: v.string(), format: resumeMaterialFormatValidator, text: v.string() },
  handler: async (ctx, args) => {
    const userId = await requireAuthenticatedUser(ctx);
    const text = args.text.replace(/\r\n?/g, '\n').trim();
    if (!text) throw new ConvexError('Material is empty');
    if (text.length > L.chars) throw new ConvexError(`Material is too long (max ${L.chars} characters)`);
    const title = args.title.trim().slice(0, L.title) || 'Material';
    const existing = await ctx.db
      .query('resumeMaterials')
      .withIndex('by_user', (q) => q.eq('userId', userId))
      .take(L.items + 1);
    // The same document again (a retried CV import, a double click) is kept once.
    const same = existing.find((row) => row.title === title && row.text === text);
    if (same) return same._id;
    const total = existing.reduce((sum, row) => sum + row.chars, 0);
    if (existing.length >= L.items || total + text.length > L.totalChars) {
      throw new ConvexError('Material limit reached: remove a document first');
    }
    return ctx.db.insert('resumeMaterials', {
      userId,
      title,
      format: args.format,
      text,
      chars: text.length,
      createdAt: Date.now(),
    });
  },
});

export const remove = mutation({
  args: { id: v.id('resumeMaterials') },
  handler: async (ctx, { id }) => {
    const userId = await requireAuthenticatedUser(ctx);
    const row = await ctx.db.get(id);
    if (!row || row.userId !== userId) throw new ConvexError('Material not found');
    await ctx.db.delete(id);
    return null;
  },
});
