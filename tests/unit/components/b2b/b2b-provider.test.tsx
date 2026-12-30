import { render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { getFunctionName } from 'convex/server';
import type { Doc, Id } from '../../../../convex/_generated/dataModel';

const mocks = vi.hoisted(() => ({
  useConvexAuth: vi.fn(),
  useQuery: vi.fn(),
}));

vi.mock('convex/react', () => ({
  useConvexAuth: () => mocks.useConvexAuth(),
  useQuery: (...args: unknown[]) => mocks.useQuery(...args),
}));

import { B2BWorkspaceProvider, useB2BWorkspace } from '@/components/b2b/b2b-provider';

const organization = {
  _id: 'organization-provider' as Id<'organizations'>,
  _creationTime: 1,
  name: 'Provider Academy',
  slug: 'provider-academy',
  status: 'active',
  ownerUserId: 'owner-provider' as Id<'users'>,
  createdBy: 'owner-provider' as Id<'users'>,
  createdAt: 1,
  updatedAt: 1,
} satisfies Doc<'organizations'>;

function membership(role: Doc<'organizationMemberships'>['role'], status: Doc<'organizationMemberships'>['status']) {
  return {
    _id: `membership-${role}-${status}` as Id<'organizationMemberships'>,
    _creationTime: 1,
    organizationId: organization._id,
    email: `${role}@example.com`,
    userId: `${role}-user` as Id<'users'>,
    role,
    status,
    invitedBy: organization.createdBy,
    invitedAt: 1,
    updatedAt: 1,
  } satisfies Doc<'organizationMemberships'>;
}

function Consumer() {
  const value = useB2BWorkspace();
  return (
    <div>
      <span>organizations:{value.organizations.length}</span>
      <span>invitations:{value.invitations.length}</span>
      <span>loading:{String(value.isLoading)}</span>
    </div>
  );
}

describe('B2BWorkspaceProvider', () => {
  beforeEach(() => {
    mocks.useConvexAuth.mockReturnValue({ isAuthenticated: true, isLoading: false });
  });

  it('does not grant the operator shell to active students or student invitations', () => {
    mocks.useQuery.mockImplementation((query) => {
      if (getFunctionName(query) === 'organizations:listMine') {
        return [{ organization, membership: membership('student', 'active') }];
      }
      return [{ organization, membership: membership('student', 'invited') }];
    });

    render(
      <B2BWorkspaceProvider>
        <Consumer />
      </B2BWorkspaceProvider>,
    );

    expect(screen.getByText('organizations:0')).toBeInTheDocument();
    expect(screen.getByText('invitations:0')).toBeInTheDocument();
    expect(screen.getByText('loading:false')).toBeInTheDocument();
  });

  it('exposes active coordinators and pending operator invitations', () => {
    mocks.useQuery.mockImplementation((query) => {
      if (getFunctionName(query) === 'organizations:listMine') {
        return [{ organization, membership: membership('coordinator', 'active') }];
      }
      return [{ organization, membership: membership('org_admin', 'invited') }];
    });

    render(
      <B2BWorkspaceProvider>
        <Consumer />
      </B2BWorkspaceProvider>,
    );

    expect(screen.getByText('organizations:1')).toBeInTheDocument();
    expect(screen.getByText('invitations:1')).toBeInTheDocument();
  });
});
