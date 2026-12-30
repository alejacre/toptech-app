import { mutation, query, type MutationCtx } from './_generated/server';
import type { Id } from './_generated/dataModel';
import { ConvexError, v } from 'convex/values';
import { getAuthUserId } from './auth';
import { requireAuthenticatedUser } from './lib/authHelpers';
import { normalizeNetworkingContact, type NetworkingContactFields } from './lib/networkingContactValidation';
import { requireOwned } from './lib/ownership';

const MAX_CONTACTS = 500;

const fieldArgs = {
  company: v.optional(v.string()),
  role: v.optional(v.string()),
  linkedinUrl: v.optional(v.string()),
  canRefer: v.optional(v.boolean()),
  notes: v.optional(v.string()),
  lastInteractionAt: v.optional(v.number()),
};

const clearable = v.union(
  v.literal('company'),
  v.literal('role'),
  v.literal('linkedinUrl'),
  v.literal('canRefer'),
  v.literal('notes'),
  v.literal('lastInteractionAt'),
);

/** The caller's networking contacts, newest first, with how many applications each referred. */
export const list = query({
  args: {},
  handler: async (ctx) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) return [];
    const contacts = await ctx.db
      .query('networkingContacts')
      .withIndex('by_user', (q) => q.eq('userId', userId))
      .order('desc')
      .take(MAX_CONTACTS);
    return Promise.all(
      contacts.map(async (contact) => {
        const referred = await ctx.db
          .query('jobApplications')
          .withIndex('by_referredByContactId', (q) => q.eq('referredByContactId', contact._id))
          .take(50);
        return { ...contact, referredApplications: referred.filter((job) => job.userId === userId).length };
      }),
    );
  },
});

/** Insert one contact for `userId` (caller owns auth), normalized and within the per-user cap. */
export async function insertNetworkingContact(
  ctx: MutationCtx,
  userId: Id<'users'>,
  fields: NetworkingContactFields & { name: string },
  source: 'manual' | 'self_mapping',
): Promise<Id<'networkingContacts'>> {
  const existing = await ctx.db
    .query('networkingContacts')
    .withIndex('by_user', (q) => q.eq('userId', userId))
    .take(MAX_CONTACTS);
  if (existing.length >= MAX_CONTACTS) throw new ConvexError('Too many contacts');
  const now = Date.now();
  return ctx.db.insert('networkingContacts', {
    userId,
    ...normalizeNetworkingContact(fields),
    source,
    createdAt: now,
    updatedAt: now,
  });
}

export const create = mutation({
  args: { name: v.string(), ...fieldArgs },
  handler: async (ctx, args) => {
    const userId = await requireAuthenticatedUser(ctx);
    return insertNetworkingContact(ctx, userId, args, 'manual');
  },
});

export const update = mutation({
  args: {
    id: v.id('networkingContacts'),
    name: v.optional(v.string()),
    ...fieldArgs,
    clear: v.optional(v.array(clearable)),
  },
  handler: async (ctx, { id, clear, ...fields }) => {
    const userId = await requireAuthenticatedUser(ctx);
    await requireOwned(ctx, 'networkingContacts', id, userId);
    const cleared: Record<string, undefined> = {};
    for (const field of clear ?? []) {
      if (fields[field] !== undefined) throw new ConvexError(`Cannot set and clear ${field}`);
      cleared[field] = undefined;
    }
    await ctx.db.patch(id, { ...cleared, ...normalizeNetworkingContact(fields), updatedAt: Date.now() });
  },
});

/** Deletes the contact; applications it referred keep the name as text but lose the link. */
export const remove = mutation({
  args: { id: v.id('networkingContacts') },
  handler: async (ctx, { id }) => {
    const userId = await requireAuthenticatedUser(ctx);
    await requireOwned(ctx, 'networkingContacts', id, userId);
    const linked = await ctx.db
      .query('jobApplications')
      .withIndex('by_referredByContactId', (q) => q.eq('referredByContactId', id))
      .take(1000);
    for (const job of linked) await ctx.db.patch(job._id, { referredByContactId: undefined });
    await ctx.db.delete(id);
  },
});
