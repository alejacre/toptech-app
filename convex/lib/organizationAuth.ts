import { ConvexError } from 'convex/values';
import type { Doc, Id } from '../_generated/dataModel';
import type { MutationCtx, QueryCtx } from '../_generated/server';
import { requireAuthenticatedUser } from './authHelpers';
import type { OrganizationRole } from './organizationValidators';
import { getOrganizationOwnerId, isB2bReaderRole, isOrganizationActive, type B2bReaderRole } from './organizationRules';

type DbCtx = MutationCtx | QueryCtx;

export { getOrganizationOwnerId, isOrganizationActive } from './organizationRules';

/**
 * A user's membership in one organization, read for an access decision.
 * `count` says which rows make it ambiguous: `'active'` ignores inactive
 * history (two active rows are ambiguous); `'all'` treats any second row,
 * active or not, as ambiguous (the cohort progress reads, which refuse any
 * state they cannot explain). A single row may still be inactive: callers
 * check `status` themselves.
 */
/** Rows one membership probe reads at most: a second one is what makes it ambiguous. */
export const MEMBERSHIP_PROBE_ROWS = 2;

export type MembershipProbe =
  { state: 'none' } | { state: 'ambiguous' } | { state: 'single'; membership: Doc<'organizationMemberships'> };

export async function probeMembership(
  ctx: DbCtx,
  organizationId: Id<'organizations'>,
  userId: Id<'users'>,
  count: 'active' | 'all',
): Promise<MembershipProbe> {
  const byUser = ctx.db
    .query('organizationMemberships')
    .withIndex('by_organization_user', (q) => q.eq('organizationId', organizationId).eq('userId', userId));
  let rows: Doc<'organizationMemberships'>[];
  if (count === 'all') {
    rows = await byUser.take(MEMBERSHIP_PROBE_ROWS);
  } else {
    rows = [];
    for await (const membership of byUser) {
      if (membership.status === 'active') rows.push(membership);
      if (rows.length === MEMBERSHIP_PROBE_ROWS) break;
    }
  }
  if (rows.length === 0) return { state: 'none' };
  if (rows.length > 1) return { state: 'ambiguous' };
  return { state: 'single', membership: rows[0] };
}

/**
 * The caller as an institutional reader (`B2B_READER_ROLES`) of one
 * organization: exactly one membership under `count`, active, with a reader
 * role. Callers keep their own error messages, so the outcome says which part failed.
 */
export async function institutionalReaderMembership(
  ctx: DbCtx,
  organizationId: Id<'organizations'>,
  userId: Id<'users'>,
  count: 'active' | 'all',
): Promise<
  | { ok: true; membership: Doc<'organizationMemberships'>; role: B2bReaderRole }
  | { ok: false; reason: 'membership' | 'role' }
> {
  const probe = await probeMembership(ctx, organizationId, userId, count);
  if (probe.state !== 'single' || probe.membership.status !== 'active') return { ok: false, reason: 'membership' };
  const { membership } = probe;
  if (!isB2bReaderRole(membership.role)) return { ok: false, reason: 'role' };
  return { ok: true, membership, role: membership.role };
}

/** Whether the user's one membership under `count` is an active student one. */
export async function hasActiveStudentMembership(
  ctx: DbCtx,
  organizationId: Id<'organizations'>,
  userId: Id<'users'>,
  count: 'active' | 'all',
): Promise<boolean> {
  const probe = await probeMembership(ctx, organizationId, userId, count);
  return probe.state === 'single' && probe.membership.status === 'active' && probe.membership.role === 'student';
}

export async function getActiveOrganizationMembership(
  ctx: DbCtx,
  organizationId: Id<'organizations'>,
  userId: Id<'users'>,
): Promise<Doc<'organizationMemberships'> | null> {
  const memberships = await ctx.db
    .query('organizationMemberships')
    .withIndex('by_organization_user', (q) => q.eq('organizationId', organizationId).eq('userId', userId))
    .collect();

  return memberships.find((membership) => membership.status === 'active') ?? null;
}

export async function getActiveB2bMemberships(
  ctx: DbCtx,
  userId: Id<'users'>,
): Promise<Array<{ organization: Doc<'organizations'>; membership: Doc<'organizationMemberships'> }>> {
  const memberships = await ctx.db
    .query('organizationMemberships')
    .withIndex('by_user', (q) => q.eq('userId', userId))
    .collect();
  const activeByOrganization = new Map<Id<'organizations'>, Doc<'organizationMemberships'>[]>();
  for (const membership of memberships) {
    if (membership.status !== 'active') continue;
    const rows = activeByOrganization.get(membership.organizationId) ?? [];
    rows.push(membership);
    activeByOrganization.set(membership.organizationId, rows);
  }

  const result = [];
  for (const rows of activeByOrganization.values()) {
    if (rows.length !== 1) continue;
    const membership = rows[0];
    if (!isB2bReaderRole(membership.role)) continue;
    const organization = await ctx.db.get(membership.organizationId);
    if (organization && isOrganizationActive(organization)) {
      result.push({ organization, membership });
    }
  }
  return result;
}

export async function hasActiveB2bMembership(ctx: DbCtx, userId: Id<'users'>): Promise<boolean> {
  return (await getActiveB2bMemberships(ctx, userId)).length > 0;
}

export async function requireOrganizationMembership(
  ctx: DbCtx,
  organizationId: Id<'organizations'>,
): Promise<{ userId: Id<'users'>; organization: Doc<'organizations'>; membership: Doc<'organizationMemberships'> }> {
  const userId = await requireAuthenticatedUser(ctx);
  const organization = await ctx.db.get(organizationId);
  if (!organization) throw new ConvexError('Organization not found');

  const membership = await getActiveOrganizationMembership(ctx, organizationId, userId);
  if (!membership) throw new ConvexError('Not authorized for this organization');

  return { userId, organization, membership };
}

export async function requireOrganizationRole(
  ctx: DbCtx,
  organizationId: Id<'organizations'>,
  allowedRoles: readonly OrganizationRole[],
): Promise<{ userId: Id<'users'>; organization: Doc<'organizations'>; membership: Doc<'organizationMemberships'> }> {
  const access = await requireOrganizationMembership(ctx, organizationId);
  if (!allowedRoles.includes(access.membership.role)) {
    throw new ConvexError('Insufficient organization role');
  }
  return access;
}

export async function requireOrganizationOwner(
  ctx: DbCtx,
  organizationId: Id<'organizations'>,
): Promise<{ userId: Id<'users'>; organization: Doc<'organizations'> }> {
  const userId = await requireAuthenticatedUser(ctx);
  const organization = await ctx.db.get(organizationId);
  if (!organization) throw new ConvexError('Organization not found');
  if (getOrganizationOwnerId(organization) !== userId) throw new ConvexError('Organization owner required');

  const membership = await getActiveOrganizationMembership(ctx, organizationId, userId);
  if (!membership || membership.role !== 'org_admin') {
    throw new ConvexError('Organization owner membership is not active');
  }
  return { userId, organization };
}

export async function requireCohortAccess(
  ctx: DbCtx,
  cohortId: Id<'cohorts'>,
): Promise<{
  userId: Id<'users'>;
  cohort: Doc<'cohorts'>;
  membership: Doc<'organizationMemberships'>;
  enrollment: Doc<'cohortEnrollments'> | null;
}> {
  const userId = await requireAuthenticatedUser(ctx);
  const cohort = await ctx.db.get(cohortId);
  if (!cohort) throw new ConvexError('Cohort not found');

  const membership = await getActiveOrganizationMembership(ctx, cohort.organizationId, userId);
  if (!membership) throw new ConvexError('Not authorized for this cohort');

  if (membership.role !== 'student') {
    return { userId, cohort, membership, enrollment: null };
  }

  const enrollment = await ctx.db
    .query('cohortEnrollments')
    .withIndex('by_cohort_user', (q) => q.eq('cohortId', cohortId).eq('userId', userId))
    .first();
  if (!enrollment || !['active', 'completed'].includes(enrollment.status)) {
    throw new ConvexError('Not enrolled in this cohort');
  }
  if (enrollment.organizationId !== cohort.organizationId) {
    throw new ConvexError('Invalid cross-tenant enrollment');
  }

  return { userId, cohort, membership, enrollment };
}
