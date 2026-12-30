import { ConvexError, v } from 'convex/values';
import { mutation, query } from './_generated/server';
import { requireAuthenticatedUser } from './lib/authHelpers';
import {
  getOrganizationOwnerId,
  isOrganizationActive,
  requireOrganizationMembership,
  requireOrganizationOwner,
  requireOrganizationRole,
} from './lib/organizationAuth';
import { cleanOrganizationName, cleanOrganizationSlug } from './lib/organizationProvisioning';

export const getById = query({
  args: { organizationId: v.id('organizations') },
  handler: async (ctx, { organizationId }) => {
    const { organization, membership } = await requireOrganizationMembership(ctx, organizationId);
    return { organization, role: membership.role };
  },
});

export const listMine = query({
  args: {},
  handler: async (ctx) => {
    const userId = await requireAuthenticatedUser(ctx);
    const memberships = await ctx.db
      .query('organizationMemberships')
      .withIndex('by_user', (q) => q.eq('userId', userId))
      .collect();

    const rows = await Promise.all(
      memberships
        .filter((membership) => membership.status === 'active')
        .map(async (membership) => ({
          membership,
          organization: await ctx.db.get(membership.organizationId),
        })),
    );
    return rows.filter((row) => row.organization !== null);
  },
});

export const update = mutation({
  args: {
    organizationId: v.id('organizations'),
    name: v.optional(v.string()),
    slug: v.optional(v.string()),
  },
  handler: async (ctx, { organizationId, name, slug }) => {
    const { organization } = await requireOrganizationRole(ctx, organizationId, ['org_admin']);
    // Archived tenants are read-only. Unarchiving (setArchived) and ownership
    // transfer stay owner-operable so an archived org can be recovered.
    if (!isOrganizationActive(organization)) throw new ConvexError('Organization is archived');
    const patch: { name?: string; slug?: string; updatedAt: number } = { updatedAt: Date.now() };
    if (name !== undefined) patch.name = cleanOrganizationName(name);
    if (slug !== undefined) {
      patch.slug = cleanOrganizationSlug(slug);
      const duplicate = await ctx.db
        .query('organizations')
        .withIndex('by_slug', (q) => q.eq('slug', patch.slug!))
        .first();
      if (duplicate && duplicate._id !== organizationId) throw new ConvexError('Organization slug already exists');
    }
    await ctx.db.patch(organizationId, patch);
    return { success: true };
  },
});

export const setArchived = mutation({
  args: { organizationId: v.id('organizations'), archived: v.boolean() },
  handler: async (ctx, { organizationId, archived }) => {
    await requireOrganizationOwner(ctx, organizationId);
    await ctx.db.patch(organizationId, {
      status: archived ? 'archived' : 'active',
      isActive: !archived,
      updatedAt: Date.now(),
    });
    return { success: true };
  },
});

export const transferOwnership = mutation({
  args: { organizationId: v.id('organizations'), newOwnerUserId: v.id('users') },
  handler: async (ctx, { organizationId, newOwnerUserId }) => {
    const { organization } = await requireOrganizationOwner(ctx, organizationId);
    const nextOwnerMembership = await ctx.db
      .query('organizationMemberships')
      .withIndex('by_organization_user', (q) => q.eq('organizationId', organizationId).eq('userId', newOwnerUserId))
      .first();
    if (!nextOwnerMembership || nextOwnerMembership.status !== 'active' || nextOwnerMembership.role !== 'org_admin') {
      throw new ConvexError('New owner must be an active org_admin');
    }
    if (getOrganizationOwnerId(organization) === newOwnerUserId) return { success: true };
    await ctx.db.patch(organizationId, { ownerUserId: newOwnerUserId, updatedAt: Date.now() });
    return { success: true };
  },
});
