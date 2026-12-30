// @vitest-environment node
import { describe, expect, it } from 'vitest';
import type { Doc, Id } from '../../../convex/_generated/dataModel';
import {
  getB2BInvitationRows,
  getB2BOrganizationRows,
  getEnrollmentActions,
  getEnrollmentInvitationMode,
  getMembershipActions,
  getStudentInvitationRows,
  isInvitationExpired,
  isB2BWorkspacePath,
} from '@/lib/b2b/access';
import { invitationExpiresAt } from '../../../convex/lib/organizationInvitations';

const organization = {
  _id: 'organization-1' as Id<'organizations'>,
  _creationTime: 1,
  name: 'Example Academy',
  slug: 'example-academy',
  status: 'active',
  ownerUserId: 'owner-1' as Id<'users'>,
  createdBy: 'owner-1' as Id<'users'>,
  createdAt: 1,
  updatedAt: 1,
} satisfies Doc<'organizations'>;

function membership(
  status: Doc<'organizationMemberships'>['status'],
  role: Doc<'organizationMemberships'>['role'] = 'org_admin',
  expiresAt?: number,
): Doc<'organizationMemberships'> {
  return {
    _id: `membership-${role}-${status}` as Id<'organizationMemberships'>,
    _creationTime: 1,
    organizationId: organization._id,
    email: `${role}@example.com`,
    userId: 'user-1' as Id<'users'>,
    role,
    status,
    invitedBy: 'owner-1' as Id<'users'>,
    invitedAt: 1,
    expiresAt,
    updatedAt: 1,
  };
}

function enrollment(status: Doc<'cohortEnrollments'>['status'], expiresAt?: number): Doc<'cohortEnrollments'> {
  return {
    _id: `enrollment-${status}` as Id<'cohortEnrollments'>,
    _creationTime: 1,
    organizationId: organization._id,
    cohortId: 'cohort-1' as Id<'cohorts'>,
    email: 'student@example.com',
    userId: status === 'invited' ? undefined : ('student-1' as Id<'users'>),
    status,
    invitedBy: 'owner-1' as Id<'users'>,
    invitedAt: 1,
    expiresAt,
    updatedAt: 1,
  };
}

describe('B2B access helpers', () => {
  it('protects localized organization routes and preserves the login locale', () => {
    expect(isB2BWorkspacePath('/organizations')).toBe(true);
    expect(isB2BWorkspacePath('/fr/organizations/org-1/cohorts/cohort-1')).toBe(true);
    expect(isB2BWorkspacePath('/admin/organizations')).toBe(false);
  });

  it('only exposes active org_admin and coordinator memberships in the operator workspace', () => {
    const rows = [
      { organization, membership: membership('active', 'org_admin') },
      { organization, membership: membership('active', 'coordinator') },
      { organization, membership: membership('active', 'student') },
      { organization, membership: membership('suspended', 'org_admin') },
    ];

    expect(getB2BOrganizationRows(rows).map((row) => row.membership.role)).toEqual(['org_admin', 'coordinator']);
  });

  it('allows pending operator invitations but excludes student invitations', () => {
    const rows = [
      { organization, membership: membership('invited', 'org_admin') },
      { organization, membership: membership('invited', 'coordinator') },
      { organization, membership: membership('invited', 'student') },
    ];

    expect(getB2BInvitationRows(rows).map((row) => row.membership.role)).toEqual(['org_admin', 'coordinator']);
    expect(getStudentInvitationRows(rows).map((row) => row.membership.role)).toEqual(['student']);
  });

  it('uses the backend seven-day fallback when an invitation has no explicit expiry', () => {
    const invitation = membership('invited', 'student');

    expect(invitationExpiresAt(invitation)).toBe(604_800_001);
    expect(isInvitationExpired(invitation, 604_800_000)).toBe(false);
    expect(isInvitationExpired(invitation, 604_800_001)).toBe(true);
  });

  it('models membership recovery without bypassing invitation acceptance', () => {
    expect(getMembershipActions(membership('invited'), { owner: false }, 10)).toEqual([
      { kind: 'status', status: 'revoked' },
    ]);
    expect(getMembershipActions(membership('invited', 'org_admin', 5), { owner: false }, 10)).toEqual([
      { kind: 'reinvite' },
      { kind: 'status', status: 'revoked' },
    ]);
    expect(getMembershipActions(membership('revoked'), { owner: false }, 10)).toEqual([{ kind: 'reinvite' }]);
    expect(getMembershipActions(membership('revoked'), { owner: false, canReinvite: false }, 10)).toEqual([]);
    expect(getMembershipActions(membership('active'), { owner: true }, 10)).toEqual([]);
    expect(getMembershipActions(membership('active'), { owner: false, protectedAdmin: true }, 10)).toEqual([]);
  });

  it('models enrollment actions using membership and archive context', () => {
    const activeStudent = membership('active', 'student');
    const suspendedStudent = membership('suspended', 'student');
    const unlinkedActiveStudent = { ...activeStudent, userId: undefined };

    expect(getEnrollmentInvitationMode(undefined)).toBe('pending');
    expect(getEnrollmentInvitationMode(activeStudent)).toBe('immediate');
    expect(getEnrollmentInvitationMode(unlinkedActiveStudent)).toBe('ineligible');
    expect(getEnrollmentActions(enrollment('active'), {}, 10)).toEqual([
      { kind: 'status', status: 'completed' },
      { kind: 'status', status: 'removed' },
    ]);
    expect(getEnrollmentActions(enrollment('withdrawn'), { membership: activeStudent }, 10)).toEqual([
      { kind: 'status', status: 'active' },
      { kind: 'status', status: 'removed' },
    ]);
    expect(getEnrollmentActions(enrollment('withdrawn'), { membership: suspendedStudent }, 10)).toEqual([
      { kind: 'status', status: 'removed' },
    ]);
    expect(getEnrollmentActions(enrollment('removed'), {}, 10)).toEqual([{ kind: 'reinvite', mode: 'pending' }]);
    expect(getEnrollmentActions(enrollment('removed'), { membership: activeStudent }, 10)).toEqual([
      { kind: 'reinvite', mode: 'immediate' },
    ]);
    expect(getEnrollmentActions(enrollment('removed'), { membership: unlinkedActiveStudent }, 10)).toEqual([]);
    expect(getEnrollmentActions(enrollment('removed'), { membership: activeStudent, canReinvite: false }, 10)).toEqual(
      [],
    );
  });
});
