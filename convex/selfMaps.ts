import { mutation, query, type MutationCtx, type QueryCtx } from './_generated/server';
import { ConvexError, v } from 'convex/values';
import type { Doc, Id } from './_generated/dataModel';
import { getAuthUserId } from './auth';
import { requireAuthenticatedUser } from './lib/authHelpers';
import { afterFeatureRowInserted } from './lib/featureRows';
import {
  selfMapDiscardedValidator,
  selfMapPreferencesValidator,
  selfMapRoleValidator,
  type SelfMapPreferences,
  type SelfMapRoleDoc,
} from './lib/selfMapValidators';
import { MAX_ROLES, normalizeSelfMapRoles, roleKey, type DiscardedRole } from '../src/lib/self-mapping/normalize';
import { insertNetworkingContact } from './networkingContacts';

/**
 * Self Mapping (Laura's priorities, section 2). A map is written only by
 * `completeJob` from the job's own result (`lib/aiJobPersistence.ts`): the
 * first map is a `selfMapping` job and spends one plan use; each recompute
 * after a discard is a `selfMappingRefine` job that patches the same row and
 * spends none, up to MAX_REFINEMENTS per map.
 */
const MAX_REFINEMENTS = 5;
const MAX_TARGET_ROLES = 5;
const MAX_TITLE_LENGTH = 120;
// Same bounds as the route's zod schema: discards are user text that reaches the prompt.
const MAX_DISCARDS_PER_RECOMPUTE = 10;
const MAX_REASON_LENGTH = 300;

type Ctx = QueryCtx | MutationCtx;

interface SavedFields {
  roles: SelfMapRoleDoc[];
  model: string;
  aiJobId: Id<'aiJobs'>;
}

export async function insertSelfMap(
  ctx: MutationCtx,
  userId: Id<'users'>,
  fields: SavedFields & { preferences: SelfMapPreferences; locale: string },
): Promise<Id<'selfMaps'>> {
  const now = Date.now();
  const id = await ctx.db.insert('selfMaps', {
    userId,
    preferences: fields.preferences,
    locale: fields.locale,
    roles: normalizeSelfMapRoles(fields.roles, []),
    discarded: [],
    refinements: 0,
    model: fields.model,
    aiJobId: fields.aiJobId,
    createdAt: now,
    updatedAt: now,
  });
  await afterFeatureRowInserted(ctx, 'selfMaps', userId);
  return id;
}

async function loadOwnedMap(ctx: Ctx, userId: Id<'users'>, selfMapId: Id<'selfMaps'>): Promise<Doc<'selfMaps'>> {
  const map = await ctx.db.get(selfMapId);
  if (!map || map.userId !== userId) throw new Error('Self map not found');
  return map;
}

/** Create-time guard for a recompute job: own map, recomputes left, none already running. */
export async function assertSelfMapRefinable(
  ctx: MutationCtx,
  userId: Id<'users'>,
  selfMapId: Id<'selfMaps'>,
  discarded: DiscardedRole[],
): Promise<void> {
  if (
    discarded.length === 0 ||
    discarded.length > MAX_DISCARDS_PER_RECOMPUTE ||
    discarded.some((d) => !d.title.trim() || d.title.length > MAX_TITLE_LENGTH || d.reason.length > MAX_REASON_LENGTH)
  ) {
    throw new Error('Invalid discards');
  }
  const map = await loadOwnedMap(ctx, userId, selfMapId);
  if (map.refinements >= MAX_REFINEMENTS) throw new Error('No recomputes left for this self map');
  for (const status of ['pending', 'processing'] as const) {
    const running = await ctx.db
      .query('aiJobs')
      .withIndex('by_user_type_status', (q) =>
        q.eq('userId', userId).eq('type', 'selfMappingRefine').eq('status', status),
      )
      .first();
    if (running) throw new Error('A recompute is already running');
  }
}

/**
 * Completion of a recompute: append the discards and add the model's new roles
 * to the ones that stayed, so a saved or liked role never disappears.
 */
export async function refineSelfMap(
  ctx: MutationCtx,
  userId: Id<'users'>,
  selfMapId: Id<'selfMaps'>,
  fields: SavedFields & { discarded: DiscardedRole[] },
): Promise<Id<'selfMaps'>> {
  const map = await loadOwnedMap(ctx, userId, selfMapId);
  const discarded = [...map.discarded, ...fields.discarded];
  // The roles that stay go in first, so a model that returns more roles than it
  // was asked for fills the free slots and never pushes a kept role out.
  const gone = new Set(fields.discarded.map((d) => roleKey(d.title)));
  const stay = map.roles.filter((role) => !gone.has(roleKey(role.title)));
  const fresh = normalizeSelfMapRoles(fields.roles, [
    ...discarded,
    ...stay.map((role) => ({ title: role.title, reason: '' })),
  ]).slice(0, Math.max(0, MAX_ROLES - stay.length));
  await ctx.db.patch(selfMapId, {
    roles: [...stay, ...fresh].sort((a, b) => b.fit - a.fit),
    discarded,
    refinements: map.refinements + 1,
    model: fields.model,
    aiJobId: fields.aiJobId,
    updatedAt: Date.now(),
  });
  return selfMapId;
}

const mapView = v.object({
  _id: v.id('selfMaps'),
  preferences: selfMapPreferencesValidator,
  locale: v.string(),
  roles: v.array(selfMapRoleValidator),
  discarded: v.array(selfMapDiscardedValidator),
  refinementsLeft: v.number(),
  createdAt: v.number(),
  updatedAt: v.number(),
});

/** The caller's newest map, or null. */
export const getLatest = query({
  args: {},
  returns: v.union(mapView, v.null()),
  handler: async (ctx) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) return null;
    const map = await ctx.db
      .query('selfMaps')
      .withIndex('by_user_created', (q) => q.eq('userId', userId))
      .order('desc')
      .first();
    if (!map) return null;
    return {
      _id: map._id,
      preferences: map.preferences,
      locale: map.locale,
      roles: map.roles,
      discarded: map.discarded,
      refinementsLeft: Math.max(0, MAX_REFINEMENTS - map.refinements),
      createdAt: map.createdAt,
      updatedAt: map.updatedAt,
    };
  },
});

// ─── "My target roles" ───────────────────────────────────────────────

const targetRoleView = v.object({
  _id: v.id('targetRoles'),
  title: v.string(),
  atsKeywords: v.array(v.string()),
  fit: v.optional(v.number()),
  selfMapId: v.optional(v.id('selfMaps')),
  createdAt: v.number(),
});

async function listOwnTargetRoles(ctx: Ctx, userId: Id<'users'>): Promise<Doc<'targetRoles'>[]> {
  const rows = await ctx.db
    .query('targetRoles')
    .withIndex('by_user', (q) => q.eq('userId', userId))
    .take(MAX_TARGET_ROLES + 1);
  return rows.sort((a, b) => a.createdAt - b.createdAt);
}

export const listTargetRoles = query({
  args: {},
  returns: v.array(targetRoleView),
  handler: async (ctx) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) return [];
    const rows = await listOwnTargetRoles(ctx, userId);
    return rows.map(({ _id, title, atsKeywords, fit, selfMapId, createdAt }) => ({
      _id,
      title,
      atsKeywords,
      fit,
      selfMapId,
      createdAt,
    }));
  },
});

/**
 * Save a target role, from a map (its keywords and fit come from the map) or
 * typed by hand. Saving the same title twice is a no-op; a sixth role is
 * refused with TARGET_ROLES_FULL.
 */
export const saveTargetRole = mutation({
  args: { title: v.string(), selfMapId: v.optional(v.id('selfMaps')) },
  returns: v.id('targetRoles'),
  handler: async (ctx, { title, selfMapId }) => {
    const userId = await requireAuthenticatedUser(ctx);
    const clean = title.replace(/\s+/g, ' ').trim();
    if (!clean || clean.length > MAX_TITLE_LENGTH) throw new Error('Invalid role title');
    const key = roleKey(clean);

    const existing = await listOwnTargetRoles(ctx, userId);
    const same = existing.find((row) => row.titleKey === key);
    if (same) return same._id;
    if (existing.length >= MAX_TARGET_ROLES) throw new ConvexError('TARGET_ROLES_FULL');

    const map = selfMapId ? await loadOwnedMap(ctx, userId, selfMapId) : null;
    const fromMap = map?.roles.find((r) => roleKey(r.title) === key);
    return await ctx.db.insert('targetRoles', {
      userId,
      title: clean,
      titleKey: key,
      atsKeywords: fromMap?.atsKeywords ?? [],
      ...(fromMap && { fit: fromMap.fit }),
      ...(map && { selfMapId: map._id }),
      createdAt: Date.now(),
    });
  },
});

export const removeTargetRole = mutation({
  args: { id: v.id('targetRoles') },
  returns: v.null(),
  handler: async (ctx, { id }) => {
    const userId = await requireAuthenticatedUser(ctx);
    const row = await ctx.db.get(id);
    if (!row || row.userId !== userId) throw new Error('Target role not found');
    await ctx.db.delete(id);
    return null;
  },
});

// ─── "Pasar al tracker" ──────────────────────────────────────────────

/**
 * Save a person the user found through a Self Mapping people search as a
 * networking contact (`source: 'self_mapping'`). The name is the one the user
 * typed: Self Mapping never suggests a person. The role, company and job
 * title must be on the caller's own map, so the source stays truthful.
 */
export const addContact = mutation({
  args: {
    selfMapId: v.id('selfMaps'),
    roleTitle: v.string(),
    company: v.string(),
    contactTitle: v.string(),
    name: v.string(),
    linkedinUrl: v.optional(v.string()),
  },
  returns: v.id('networkingContacts'),
  handler: async (ctx, { selfMapId, roleTitle, company, contactTitle, name, linkedinUrl }) => {
    const userId = await requireAuthenticatedUser(ctx);
    const map = await loadOwnedMap(ctx, userId, selfMapId);
    const role = map.roles.find((r) => roleKey(r.title) === roleKey(roleTitle));
    const onMap =
      role &&
      role.companies.some((c) => roleKey(c.name) === roleKey(company)) &&
      // A contact title from the map, or someone doing the role itself there (a possible referral).
      [...role.contactTitles, role.title].some((title) => roleKey(title) === roleKey(contactTitle));
    if (!role || !onMap) throw new Error('Not on this self map');
    return insertNetworkingContact(
      ctx,
      userId,
      {
        name,
        company,
        role: contactTitle,
        ...(linkedinUrl?.trim() && { linkedinUrl }),
        notes: `Self Mapping: ${role.title}`,
      },
      'self_mapping',
    );
  },
});
