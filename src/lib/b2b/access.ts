import type { Doc } from '../../../convex/_generated/dataModel';
import { isOrganizationInvitationExpired } from '../../../convex/lib/organizationInvitations';
import {
  ENROLLMENT_STATUS_TRANSITIONS,
  getOrganizationOwnerId,
  isB2bReaderRole,
  isPendingStudentInvitation,
  type B2bReaderRole,
} from '../../../convex/lib/organizationRules';
import { routing } from '@/i18n/routing';

// The domain rules come from convex/lib/organizationRules.ts, which Convex
// enforces; this module only shapes them for the B2B workspace UI.

const B2B_WORKSPACE_PATTERN = new RegExp(`^/(?:(?:${routing.locales.join('|')})/)?organizations(?:/|$)`);

type B2BOperatorRole = B2bReaderRole;
export type OrganizationRole = Doc<'organizationMemberships'>['role'];
export type MembershipStatus = Doc<'organizationMemberships'>['status'];
export type CohortStatus = Doc<'cohorts'>['status'];
export type EnrollmentStatus = Doc<'cohortEnrollments'>['status'];

type OrganizationQueryRow = {
  membership: Doc<'organizationMemberships'>;
  organization: Doc<'organizations'> | null;
};

export type B2BOrganizationRow = {
  membership: Doc<'organizationMemberships'> & { role: B2BOperatorRole };
  organization: Doc<'organizations'>;
};

export type B2BInvitationRow = B2BOrganizationRow;
export type StudentInvitationRow = {
  membership: Doc<'organizationMemberships'> & { role: 'student' };
  organization: Doc<'organizations'>;
};

export type MembershipAction = { kind: 'status'; status: Exclude<MembershipStatus, 'invited'> } | { kind: 'reinvite' };

/**
 * Projection returned by `organizationMemberships.listForOrganization`: the
 * fields the workspace UI renders. Email-delivery bookkeeping never reaches
 * the client.
 */
export type OrganizationMembershipSummary = Pick<
  Doc<'organizationMemberships'>,
  '_id' | 'email' | 'userId' | 'role' | 'status' | 'invitedAt' | 'expiresAt' | 'invitationEmailStatus'
>;

export type EnrollmentInvitationMode = 'pending' | 'immediate' | 'ineligible';

export type EnrollmentAction =
  | { kind: 'status'; status: Exclude<EnrollmentStatus, 'invited'> }
  | { kind: 'reinvite'; mode: Exclude<EnrollmentInvitationMode, 'ineligible'> };

export function getB2BOrganizationRows(rows: readonly OrganizationQueryRow[] | undefined): B2BOrganizationRow[] {
  return (rows ?? []).filter(
    (row): row is B2BOrganizationRow =>
      row.organization !== null && row.membership.status === 'active' && isB2bReaderRole(row.membership.role),
  );
}

export function getB2BInvitationRows(rows: readonly OrganizationQueryRow[] | undefined): B2BInvitationRow[] {
  return (rows ?? []).filter(
    (row): row is B2BInvitationRow =>
      row.organization !== null && row.membership.status === 'invited' && isB2bReaderRole(row.membership.role),
  );
}

export function getStudentInvitationRows(rows: readonly OrganizationQueryRow[] | undefined): StudentInvitationRow[] {
  return (rows ?? []).filter((row): row is StudentInvitationRow => isPendingStudentInvitation(row));
}

export function canManageOrganization(role: OrganizationRole): role is 'org_admin' {
  return role === 'org_admin';
}

export function isOrganizationOwner(row: B2BOrganizationRow): boolean {
  return row.membership.userId === getOrganizationOwnerId(row.organization);
}

export function isInvitationExpired(
  record: Pick<Doc<'organizationMemberships'> | Doc<'cohortEnrollments'>, 'status' | 'invitedAt' | 'expiresAt'>,
  now = Date.now(),
): boolean {
  return record.status === 'invited' && isOrganizationInvitationExpired(record, now);
}

export function getMembershipActions(
  membership: Pick<Doc<'organizationMemberships'>, 'status' | 'userId' | 'invitedAt' | 'expiresAt'>,
  {
    owner,
    canReinvite = true,
    protectedAdmin = false,
  }: {
    owner: boolean;
    canReinvite?: boolean;
    protectedAdmin?: boolean;
  },
  now = Date.now(),
): MembershipAction[] {
  if (owner || protectedAdmin) return [];

  switch (membership.status) {
    case 'invited': {
      const actions: MembershipAction[] = [{ kind: 'status', status: 'revoked' }];
      if (canReinvite && isInvitationExpired(membership, now)) {
        actions.unshift({ kind: 'reinvite' });
      }
      return actions;
    }
    case 'active':
      return [
        { kind: 'status', status: 'suspended' },
        { kind: 'status', status: 'revoked' },
      ];
    case 'suspended': {
      const actions: MembershipAction[] = [{ kind: 'status', status: 'revoked' }];
      if (membership.userId) actions.unshift({ kind: 'status', status: 'active' });
      return actions;
    }
    case 'revoked':
      return canReinvite ? [{ kind: 'reinvite' }] : [];
  }
}

export function getEnrollmentInvitationMode(
  membership: Pick<Doc<'organizationMemberships'>, 'role' | 'status' | 'userId'> | undefined,
): EnrollmentInvitationMode {
  if (!membership) return 'pending';
  if (membership.role !== 'student') return 'ineligible';
  if (membership.status === 'invited') return 'pending';
  if (membership.status === 'active' && membership.userId) return 'immediate';
  return 'ineligible';
}

export function getEnrollmentActions(
  enrollment: Doc<'cohortEnrollments'>,
  {
    membership,
    canReinvite = true,
  }: {
    membership?: Pick<Doc<'organizationMemberships'>, 'role' | 'status' | 'userId'>;
    canReinvite?: boolean;
  } = {},
  now = Date.now(),
): EnrollmentAction[] {
  const invitationMode = getEnrollmentInvitationMode(membership);
  const reinviteAction: EnrollmentAction[] =
    canReinvite && invitationMode !== 'ineligible' ? [{ kind: 'reinvite', mode: invitationMode }] : [];

  // Status changes are Convex's transition table; reactivating needs an
  // account that can take the seat at once, and a lapsed invitation or a
  // removed enrollment can be sent again.
  const statusActions = ENROLLMENT_STATUS_TRANSITIONS[enrollment.status]
    .filter((status) => status !== 'active' || invitationMode === 'immediate')
    .map((status): EnrollmentAction => ({ kind: 'status', status: status as Exclude<EnrollmentStatus, 'invited'> }));
  const canResend = enrollment.status === 'removed' || isInvitationExpired(enrollment, now);
  return canResend ? [...reinviteAction, ...statusActions] : statusActions;
}

export function isB2BWorkspacePath(pathname: string): boolean {
  return B2B_WORKSPACE_PATTERN.test(pathname);
}
