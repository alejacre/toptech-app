import React from 'react';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { getFunctionName } from 'convex/server';
import type { Doc, Id } from '../../../../convex/_generated/dataModel';
import type { B2BOrganizationRow } from '@/lib/b2b/access';

const mocks = vi.hoisted(() => ({
  useQuery: vi.fn(),
  useMutation: vi.fn(),
  useB2BWorkspace: vi.fn(),
  updateOrganization: vi.fn(),
  setArchived: vi.fn(),
  inviteMember: vi.fn(),
  updateMemberRole: vi.fn(),
  updateMemberStatus: vi.fn(),
  resendInvitationEmail: vi.fn(),
  createCohort: vi.fn(),
}));

vi.mock('convex/react', () => ({
  useQuery: (...args: unknown[]) => mocks.useQuery(...args),
  useMutation: (reference: unknown) => mocks.useMutation(reference),
}));

vi.mock('@/components/b2b/b2b-provider', () => ({
  useB2BWorkspace: () => mocks.useB2BWorkspace(),
}));

const organizationId = 'organization-container' as Id<'organizations'>;
const ownerId = 'owner-container' as Id<'users'>;

const organization = {
  _id: organizationId,
  _creationTime: 1,
  name: 'Container Academy',
  slug: 'container-academy',
  status: 'active',
  ownerUserId: ownerId,
  createdBy: ownerId,
  createdAt: 1,
  updatedAt: 1,
} satisfies Doc<'organizations'>;

const ownerMembership = {
  _id: 'membership-container-owner' as Id<'organizationMemberships'>,
  _creationTime: 1,
  organizationId,
  email: 'owner@example.com',
  userId: ownerId,
  role: 'org_admin',
  status: 'active',
  invitedBy: ownerId,
  invitedAt: 1,
  updatedAt: 1,
} satisfies Doc<'organizationMemberships'>;

const studentMembership = {
  _id: 'membership-container-student' as Id<'organizationMemberships'>,
  _creationTime: 1,
  organizationId,
  email: 'student@example.com',
  userId: 'student-container' as Id<'users'>,
  role: 'student',
  status: 'active',
  invitedBy: ownerId,
  invitedAt: 1,
  updatedAt: 1,
} satisfies Doc<'organizationMemberships'>;

const cohort = {
  _id: 'cohort-container' as Id<'cohorts'>,
  _creationTime: 1,
  organizationId,
  name: 'Container cohort',
  status: 'active',
  createdBy: ownerId,
  createdAt: 1,
  updatedAt: 1,
} satisfies Doc<'cohorts'>;

const access = {
  organization,
  membership: ownerMembership,
} satisfies B2BOrganizationRow;

import { OrganizationWorkspace } from '@/components/b2b/organization-workspace';

describe('OrganizationWorkspace container', () => {
  beforeEach(() => {
    mocks.useB2BWorkspace.mockReturnValue({ organizations: [access] });
    mocks.useQuery.mockImplementation((query) => {
      const functionName = getFunctionName(query);
      if (functionName === 'organizationMemberships:listForOrganization') {
        return [ownerMembership, studentMembership];
      }
      if (functionName === 'cohorts:listForOrganization') return [cohort];
      throw new Error('Unexpected query');
    });
    mocks.useMutation.mockImplementation((mutation) => {
      const functionName = getFunctionName(mutation);
      if (functionName === 'organizations:update') return mocks.updateOrganization;
      if (functionName === 'organizations:setArchived') return mocks.setArchived;
      if (functionName === 'organizationMemberships:invite') return mocks.inviteMember;
      if (functionName === 'organizationMemberships:updateRole') return mocks.updateMemberRole;
      if (functionName === 'organizationMemberships:updateStatus') return mocks.updateMemberStatus;
      if (functionName === 'organizationMemberships:resendInvitationEmail') return mocks.resendInvitationEmail;
      if (functionName === 'cohorts:create') return mocks.createCohort;
      throw new Error('Unexpected mutation');
    });
    mocks.updateOrganization.mockResolvedValue({ success: true });
    mocks.setArchived.mockResolvedValue({ success: true });
    mocks.inviteMember.mockResolvedValue(studentMembership._id);
    mocks.updateMemberRole.mockResolvedValue({ success: true });
    mocks.updateMemberStatus.mockResolvedValue({ success: true });
    mocks.resendInvitationEmail.mockResolvedValue({ success: true });
    mocks.createCohort.mockResolvedValue(cohort._id);
  });

  it('adapts organization, membership, and cohort actions to the Convex contracts', async () => {
    const user = userEvent.setup();
    render(<OrganizationWorkspace organizationId={organizationId} />);

    await user.click(screen.getByRole('button', { name: 'edit' }));
    const organizationName = screen.getByLabelText('name', { selector: '#organization-name' });
    const organizationSlug = screen.getByLabelText('slug');
    await user.clear(organizationName);
    await user.type(organizationName, 'Updated Academy');
    await user.clear(organizationSlug);
    await user.type(organizationSlug, 'updated-academy');
    await user.click(screen.getByRole('button', { name: 'save' }));

    await waitFor(() =>
      expect(mocks.updateOrganization).toHaveBeenCalledWith({
        organizationId,
        name: 'Updated Academy',
        slug: 'updated-academy',
      }),
    );

    await user.type(screen.getByLabelText('inviteEmail'), 'new-member@example.com');
    await user.click(screen.getByRole('button', { name: 'invite' }));
    await waitFor(() =>
      expect(mocks.inviteMember).toHaveBeenCalledWith({
        organizationId,
        email: 'new-member@example.com',
        role: 'student',
      }),
    );

    await user.selectOptions(screen.getByRole('combobox', { name: 'changeRole' }), 'coordinator');
    await waitFor(() =>
      expect(mocks.updateMemberRole).toHaveBeenCalledWith({
        membershipId: studentMembership._id,
        role: 'coordinator',
      }),
    );

    await user.click(screen.getByRole('button', { name: 'changeStatus' }));
    await user.click(screen.getByRole('menuitem', { name: 'membership.suspended' }));
    await waitFor(() =>
      expect(mocks.updateMemberStatus).toHaveBeenCalledWith({
        membershipId: studentMembership._id,
        status: 'suspended',
      }),
    );

    await user.type(screen.getByLabelText('name', { selector: '#cohort-name' }), 'Autumn cohort');
    await user.click(screen.getByRole('button', { name: 'create' }));
    await waitFor(() =>
      expect(mocks.createCohort).toHaveBeenCalledWith({
        organizationId,
        name: 'Autumn cohort',
        startsAt: undefined,
        endsAt: undefined,
      }),
    );

    await user.click(screen.getByRole('button', { name: 'archive' }));
    const dialog = screen.getByRole('dialog');
    await user.click(within(dialog).getByRole('button', { name: 'archive' }));
    await waitFor(() => expect(mocks.setArchived).toHaveBeenCalledWith({ organizationId, archived: true }));
  });
});
