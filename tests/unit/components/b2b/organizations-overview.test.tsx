import React from 'react';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Doc, Id } from '../../../../convex/_generated/dataModel';
import { render } from '../../../utils/render';
import type { B2BInvitationRow, B2BOrganizationRow } from '@/lib/b2b/access';

import { OrganizationsOverviewView } from '@/components/b2b/organizations-overview';

const organizationId = 'organization-1' as Id<'organizations'>;
const membershipId = 'membership-1' as Id<'organizationMemberships'>;

describe('OrganizationsOverview', () => {
  const acceptInvitation = vi.fn();
  let organizations: B2BOrganizationRow[];
  let invitations: B2BInvitationRow[];

  beforeEach(() => {
    acceptInvitation.mockReset();
    acceptInvitation.mockResolvedValue({ success: true });
    organizations = [
      {
        organization: {
          _id: organizationId,
          _creationTime: 1,
          name: 'Example Academy',
          slug: 'example-academy',
          status: 'active',
          ownerUserId: 'owner-1' as Id<'users'>,
          createdBy: 'owner-1' as Id<'users'>,
          createdAt: 1,
          updatedAt: 1,
        } satisfies Doc<'organizations'>,
        membership: {
          _id: 'active-membership' as Id<'organizationMemberships'>,
          _creationTime: 1,
          organizationId,
          email: 'admin@example.com',
          userId: 'owner-1' as Id<'users'>,
          role: 'org_admin',
          status: 'active',
          invitedBy: 'owner-1' as Id<'users'>,
          invitedAt: 1,
          updatedAt: 1,
        },
      },
    ];
    invitations = [
      {
        organization: {
          _id: 'organization-2' as Id<'organizations'>,
          _creationTime: 1,
          name: 'Second Academy',
          slug: 'second-academy',
          status: 'active',
          ownerUserId: 'owner-2' as Id<'users'>,
          createdBy: 'owner-2' as Id<'users'>,
          createdAt: 1,
          updatedAt: 1,
        } satisfies Doc<'organizations'>,
        membership: {
          _id: membershipId,
          _creationTime: 1,
          organizationId: 'organization-2' as Id<'organizations'>,
          email: 'coordinator@example.com',
          userId: 'coordinator-1' as Id<'users'>,
          role: 'coordinator',
          status: 'invited',
          invitedBy: 'owner-2' as Id<'users'>,
          invitedAt: 1,
          expiresAt: Date.now() + 60_000,
          updatedAt: 1,
        },
      },
    ];
  });

  it('composes active organizations and pending invitations', () => {
    render(
      <OrganizationsOverviewView
        organizations={organizations}
        invitations={invitations}
        onAcceptInvitation={acceptInvitation}
      />,
    );

    expect(screen.getByRole('heading', { name: 'title' })).toBeInTheDocument();
    expect(screen.getByText('Example Academy')).toBeInTheDocument();
    expect(screen.getByText('Second Academy')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /Example Academy/ })).toHaveAttribute(
      'href',
      `/organizations/${organizationId}`,
    );
  });

  it('accepts a pending coordinator invitation through the existing mutation', async () => {
    const user = userEvent.setup();
    render(
      <OrganizationsOverviewView
        organizations={organizations}
        invitations={invitations}
        onAcceptInvitation={acceptInvitation}
      />,
    );

    await user.click(screen.getByRole('button', { name: 'acceptFor' }));

    await waitFor(() => expect(acceptInvitation).toHaveBeenCalledWith(membershipId));
    expect(screen.getByRole('status')).toHaveTextContent('accepted');
  });
});
