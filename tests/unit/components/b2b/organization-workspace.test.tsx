import React from 'react';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Doc, Id } from '../../../../convex/_generated/dataModel';
import { render } from '../../../utils/render';
import { OrganizationWorkspaceView } from '@/components/b2b/organization-workspace';
import type { B2BOrganizationRow } from '@/lib/b2b/access';

const organizationId = 'organization-1' as Id<'organizations'>;
const ownerId = 'owner-1' as Id<'users'>;

const organization = {
  _id: organizationId,
  _creationTime: 1,
  name: 'Example Academy',
  slug: 'example-academy',
  status: 'active',
  ownerUserId: ownerId,
  createdBy: ownerId,
  createdAt: 1,
  updatedAt: 1,
} satisfies Doc<'organizations'>;

const ownerMembership = {
  _id: 'membership-owner' as Id<'organizationMemberships'>,
  _creationTime: 1,
  organizationId,
  email: 'owner@example.com',
  userId: ownerId,
  role: 'org_admin',
  status: 'active',
  invitedBy: ownerId,
  invitedAt: 1,
  acceptedAt: 1,
  updatedAt: 1,
} satisfies Doc<'organizationMemberships'>;

const studentMembership = {
  _id: 'membership-student' as Id<'organizationMemberships'>,
  _creationTime: 1,
  organizationId,
  email: 'student@example.com',
  userId: 'student-1' as Id<'users'>,
  role: 'student',
  status: 'active',
  invitedBy: ownerId,
  invitedAt: 1,
  acceptedAt: 1,
  updatedAt: 1,
} satisfies Doc<'organizationMemberships'>;

const cohort = {
  _id: 'cohort-1' as Id<'cohorts'>,
  _creationTime: 1,
  organizationId,
  name: 'Spring 2026',
  status: 'active',
  createdBy: ownerId,
  createdAt: 1,
  updatedAt: 1,
} satisfies Doc<'cohorts'>;

function access(role: 'org_admin' | 'coordinator'): B2BOrganizationRow {
  return {
    organization,
    membership: {
      ...ownerMembership,
      _id: `membership-${role}` as Id<'organizationMemberships'>,
      userId: role === 'org_admin' ? ownerId : ('coordinator-1' as Id<'users'>),
      email: `${role}@example.com`,
      role,
    },
  };
}

function props(role: 'org_admin' | 'coordinator') {
  return {
    access: access(role),
    memberships: [ownerMembership, studentMembership],
    cohorts: [cohort],
    pendingKey: null,
    feedback: null,
    onUpdateOrganization: vi.fn().mockResolvedValue(true),
    onSetArchived: vi.fn().mockResolvedValue(true),
    onInviteMember: vi.fn().mockResolvedValue(true),
    onUpdateMemberRole: vi.fn().mockResolvedValue(true),
    onUpdateMemberStatus: vi.fn().mockResolvedValue(true),
    onResendInvitationEmail: vi.fn().mockResolvedValue(true),
    onReinviteMember: vi.fn().mockResolvedValue(true),
    onCreateCohort: vi.fn().mockResolvedValue(true),
  };
}

describe('OrganizationWorkspaceView', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('renders org_admin controls for invitations, memberships, organization recovery, and cohorts', async () => {
    const user = userEvent.setup();
    const viewProps = props('org_admin');
    render(<OrganizationWorkspaceView {...viewProps} />);

    expect(screen.getByRole('button', { name: 'edit' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'archive' })).toBeInTheDocument();

    await user.type(screen.getByLabelText('inviteEmail'), 'new@example.com');
    await user.click(screen.getByRole('button', { name: 'invite' }));
    await waitFor(() =>
      expect(viewProps.onInviteMember).toHaveBeenCalledWith({
        email: 'new@example.com',
        role: 'student',
      }),
    );

    await user.type(screen.getByLabelText('name', { selector: '#cohort-name' }), 'Autumn 2026');
    await user.click(screen.getByRole('button', { name: 'create' }));
    await waitFor(() =>
      expect(viewProps.onCreateCohort).toHaveBeenCalledWith({
        name: 'Autumn 2026',
        startsAt: undefined,
        endsAt: undefined,
      }),
    );

    expect(screen.getByRole('combobox', { name: 'changeRole' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'changeStatus' })).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'changeStatus' }));
    await user.click(screen.getByRole('menuitem', { name: 'membership.revoked' }));
    expect(screen.getByRole('heading', { name: 'revokeConfirmTitle' })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'membership.revoked' }));
    await waitFor(() => expect(viewProps.onUpdateMemberStatus).toHaveBeenCalledWith(studentMembership._id, 'revoked'));
  });

  it('keeps coordinator navigation readable while removing every mutation control', () => {
    render(<OrganizationWorkspaceView {...props('coordinator')} />);

    expect(screen.getByText('readOnly')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'edit' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'archive' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'invite' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'create' })).not.toBeInTheDocument();
    expect(screen.queryByRole('combobox', { name: 'inviteRole' })).not.toBeInTheDocument();
    expect(screen.queryByRole('combobox', { name: 'changeRole' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'changeStatus' })).not.toBeInTheDocument();
    expect(screen.getByRole('link', { name: new RegExp(cohort.name) })).toHaveAttribute(
      'href',
      `/organizations/${organizationId}/cohorts/${cohort._id}`,
    );
  });

  it('keeps invitation and cohort actions aligned with their form controls', () => {
    render(<OrganizationWorkspaceView {...props('org_admin')} />);

    expect(screen.getByLabelText('inviteEmail')).toHaveClass('h-10');
    expect(screen.getByRole('combobox', { name: 'inviteRole' })).toHaveClass('h-10');
    expect(screen.getByRole('button', { name: 'invite' })).toHaveClass('h-10');
    expect(screen.getByLabelText('name', { selector: '#cohort-name' })).toHaveClass('h-10');
    expect(screen.getByRole('button', { name: 'create' })).toHaveClass('h-10');
  });

  it('shows invitation email delivery state and lets administrators retry failed delivery', async () => {
    const user = userEvent.setup();
    const invitedMembership = {
      ...studentMembership,
      userId: undefined,
      status: 'invited' as const,
      acceptedAt: undefined,
      expiresAt: Date.now() + 60_000,
      invitationEmailStatus: 'failed' as const,
    };
    const viewProps = {
      ...props('org_admin'),
      memberships: [ownerMembership, invitedMembership],
    };

    render(<OrganizationWorkspaceView {...viewProps} />);

    expect(screen.getByText('emailDelivery.failed')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'changeStatus' }));
    await user.click(screen.getByRole('menuitem', { name: 'sendEmail' }));

    expect(viewProps.onResendInvitationEmail).toHaveBeenCalledWith(invitedMembership._id);
  });

  it('disables demotion and access removal for the final active administrator', () => {
    const finalAdmin = {
      ...ownerMembership,
      _id: 'membership-final-admin' as Id<'organizationMemberships'>,
      userId: 'admin-2' as Id<'users'>,
      email: 'admin-2@example.com',
    };

    render(<OrganizationWorkspaceView {...props('org_admin')} memberships={[finalAdmin]} />);

    expect(screen.getByRole('combobox', { name: 'changeRole' })).toBeDisabled();
    expect(screen.getByText('lastAdminProtected')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'changeStatus' })).not.toBeInTheDocument();
  });

  it('renders durable empty membership and cohort states', () => {
    render(<OrganizationWorkspaceView {...props('org_admin')} memberships={[]} cohorts={[]} />);

    expect(screen.getAllByText('empty')).toHaveLength(2);
    expect(screen.queryByRole('searchbox')).not.toBeInTheDocument();
  });

  describe('members table controls', () => {
    const expiredInvitation = {
      ...studentMembership,
      _id: 'membership-expired' as Id<'organizationMemberships'>,
      email: 'expired@example.com',
      userId: undefined,
      status: 'invited' as const,
      acceptedAt: undefined,
      invitedAt: 3,
      expiresAt: 1,
    };
    const laterStudent = {
      ...studentMembership,
      _id: 'membership-later' as Id<'organizationMemberships'>,
      email: 'zed@example.com',
      userId: 'student-2' as Id<'users'>,
      invitedAt: 5,
    };

    function renderedEmails(): string[] {
      const table = screen.getByRole('columnheader', { name: /email/ }).closest('table');
      if (!table) throw new Error('members table not rendered');
      return within(table.tBodies[0])
        .getAllByRole('row')
        .map((row) => within(row).getByText(/@example\.com$/).textContent ?? '');
    }

    it('narrows rows by case-insensitive email search and by the displayed status, including derived expiry', async () => {
      const user = userEvent.setup();
      render(
        <OrganizationWorkspaceView
          {...props('org_admin')}
          memberships={[ownerMembership, studentMembership, expiredInvitation]}
        />,
      );

      const search = screen.getByRole('searchbox', { name: 'searchByEmail' });
      await user.type(search, 'STUDENT@');
      expect(renderedEmails()).toEqual(['student@example.com']);

      await user.clear(search);
      await user.selectOptions(screen.getByLabelText('filterStatus'), 'expired');
      expect(renderedEmails()).toEqual(['expired@example.com']);

      await user.selectOptions(screen.getByLabelText('filterStatus'), 'invited');
      expect(screen.getByText('noMatches')).toBeInTheDocument();

      await user.selectOptions(screen.getByLabelText('filterStatus'), 'active');
      expect(renderedEmails()).toEqual(['owner@example.com', 'student@example.com']);
    });

    it('sorts newest invitations first by default and lets a click cycle a column through aria-sort', async () => {
      const user = userEvent.setup();
      render(
        <OrganizationWorkspaceView
          {...props('org_admin')}
          memberships={[ownerMembership, studentMembership, laterStudent]}
        />,
      );

      const emailHead = screen.getByRole('columnheader', { name: /email/ });
      const invitedHead = screen.getByRole('columnheader', { name: /invitedAt/ });
      expect(invitedHead).toHaveAttribute('aria-sort', 'descending');
      expect(emailHead).toHaveAttribute('aria-sort', 'none');
      expect(renderedEmails()).toEqual(['zed@example.com', 'owner@example.com', 'student@example.com']);

      await user.click(within(emailHead).getByRole('button'));
      expect(emailHead).toHaveAttribute('aria-sort', 'ascending');
      expect(invitedHead).toHaveAttribute('aria-sort', 'none');
      expect(renderedEmails()).toEqual(['owner@example.com', 'student@example.com', 'zed@example.com']);

      await user.click(within(emailHead).getByRole('button'));
      expect(emailHead).toHaveAttribute('aria-sort', 'descending');
      expect(renderedEmails()).toEqual(['zed@example.com', 'student@example.com', 'owner@example.com']);
    });

    it('shows a no-match state distinct from the empty state and restores rows when filters are cleared', async () => {
      const user = userEvent.setup();
      render(<OrganizationWorkspaceView {...props('org_admin')} />);

      const search = screen.getByRole('searchbox', { name: 'searchByEmail' });
      await user.type(search, 'nobody');
      expect(screen.getByText('noMatches')).toBeInTheDocument();
      expect(screen.queryByText('empty')).not.toBeInTheDocument();
      expect(screen.queryByRole('columnheader', { name: /email/ })).not.toBeInTheDocument();

      await user.click(screen.getByRole('button', { name: 'clearFilters' }));
      expect(search).toHaveValue('');
      expect(renderedEmails()).toEqual(['owner@example.com', 'student@example.com']);
    });
  });
});
