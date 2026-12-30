import { ConvexError } from 'convex/values';
import type { Id } from '../_generated/dataModel';
import type { MutationCtx } from '../_generated/server';
import { normalizeEmail } from './utils';

type OrganizationProvisioningCtx = Pick<MutationCtx, 'db'>;

export function cleanOrganizationName(name: string): string {
  const value = name.trim();
  if (value.length < 2 || value.length > 120) {
    throw new ConvexError('Organization name must be between 2 and 120 characters');
  }
  return value;
}

export function cleanOrganizationSlug(slug: string): string {
  const value = slug.trim().toLowerCase();
  if (!/^[a-z0-9](?:[a-z0-9-]{1,61}[a-z0-9])?$/.test(value)) {
    throw new ConvexError('Organization slug must be 3-63 lowercase letters, numbers, or hyphens');
  }
  return value;
}

export async function provisionOrganization(
  ctx: OrganizationProvisioningCtx,
  args: {
    name: string;
    slug: string;
    ownerUserId: Id<'users'>;
    ownerEmail: string;
    createdByUserId: Id<'users'>;
  },
): Promise<{
  organizationId: Id<'organizations'>;
  membershipId: Id<'organizationMemberships'>;
  name: string;
  slug: string;
}> {
  const name = cleanOrganizationName(args.name);
  const slug = cleanOrganizationSlug(args.slug);
  const ownerEmail = normalizeEmail(args.ownerEmail);
  if (!ownerEmail) throw new ConvexError('A verified account email is required');

  const duplicate = await ctx.db
    .query('organizations')
    .withIndex('by_slug', (q) => q.eq('slug', slug))
    .first();
  if (duplicate) throw new ConvexError('Organization slug already exists');

  const now = Date.now();
  const organizationId = await ctx.db.insert('organizations', {
    name,
    slug,
    status: 'active',
    ownerUserId: args.ownerUserId,
    createdBy: args.createdByUserId,
    createdAt: now,
    updatedAt: now,
  });
  const membershipId = await ctx.db.insert('organizationMemberships', {
    organizationId,
    email: ownerEmail,
    userId: args.ownerUserId,
    role: 'org_admin',
    status: 'active',
    invitedBy: args.createdByUserId,
    invitedAt: now,
    acceptedAt: now,
    updatedAt: now,
  });

  return { organizationId, membershipId, name, slug };
}
