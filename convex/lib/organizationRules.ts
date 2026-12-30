import type { Doc, Id } from '../_generated/dataModel';
import type { EnrollmentStatus, OrganizationRole } from './organizationValidators';

// Pure B2B domain rules: Convex enforces them, the B2B UI (src/lib/b2b/access.ts)
// and the MCP render from them. Type-only imports, so the browser bundles no
// server code.

/** Roles that read a tenant's cohorts and progress (institutional readers). */
export const B2B_READER_ROLES = ['org_admin', 'coordinator'] as const satisfies readonly OrganizationRole[];
export type B2bReaderRole = (typeof B2B_READER_ROLES)[number];

export function isB2bReaderRole(role: OrganizationRole): role is B2bReaderRole {
  return (B2B_READER_ROLES as readonly OrganizationRole[]).includes(role);
}

export function getOrganizationOwnerId(organization: Doc<'organizations'>): Id<'users'> {
  return organization.ownerUserId ?? organization.createdBy;
}

/** Rows written before `status` existed use the legacy `isActive` flag. */
export function organizationStatus(organization: Doc<'organizations'>): 'active' | 'archived' {
  if (organization.status) return organization.status;
  return organization.isActive === false ? 'archived' : 'active';
}

export function isOrganizationActive(organization: Doc<'organizations'>): boolean {
  return organizationStatus(organization) === 'active';
}

/** The status changes an org admin may make to a cohort enrollment. */
export const ENROLLMENT_STATUS_TRANSITIONS: Record<EnrollmentStatus, readonly EnrollmentStatus[]> = {
  invited: ['removed'],
  active: ['completed', 'removed'],
  completed: ['active', 'removed'],
  withdrawn: ['active', 'removed'],
  removed: [],
};

/** A pending invitation for the signed-in student, as `organizationMemberships.listMine` returns it. */
export function isPendingStudentInvitation<
  R extends { membership: Pick<Doc<'organizationMemberships'>, 'status' | 'role'>; organization: unknown },
>(row: R): row is R & { organization: NonNullable<R['organization']> } {
  return row.organization !== null && row.membership.status === 'invited' && row.membership.role === 'student';
}
