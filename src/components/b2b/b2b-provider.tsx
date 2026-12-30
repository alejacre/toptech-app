'use client';

import { createContext, useContext, useMemo } from 'react';
import { useConvexAuth, useQuery } from 'convex/react';
import { api } from '../../../convex/_generated/api';
import {
  getB2BInvitationRows,
  getB2BOrganizationRows,
  type B2BInvitationRow,
  type B2BOrganizationRow,
} from '@/lib/b2b/access';

interface B2BWorkspaceContextValue {
  isAuthenticated: boolean;
  isLoading: boolean;
  organizations: B2BOrganizationRow[];
  invitations: B2BInvitationRow[];
}

const B2BWorkspaceContext = createContext<B2BWorkspaceContextValue | null>(null);

export function B2BWorkspaceProvider({ children }: { children: React.ReactNode }) {
  const { isAuthenticated, isLoading: authLoading } = useConvexAuth();
  const rawOrganizations = useQuery(api.organizations.listMine, isAuthenticated ? {} : 'skip');
  const rawInvitations = useQuery(api.organizationMemberships.listPendingInvitations, isAuthenticated ? {} : 'skip');

  const value = useMemo<B2BWorkspaceContextValue>(() => {
    const organizations = getB2BOrganizationRows(rawOrganizations);
    const invitations = getB2BInvitationRows(rawInvitations);

    return {
      isAuthenticated,
      isLoading: authLoading || (isAuthenticated && (rawOrganizations === undefined || rawInvitations === undefined)),
      organizations,
      invitations,
    };
  }, [authLoading, isAuthenticated, rawInvitations, rawOrganizations]);

  return <B2BWorkspaceContext.Provider value={value}>{children}</B2BWorkspaceContext.Provider>;
}

export function useB2BWorkspace(): B2BWorkspaceContextValue {
  const value = useContext(B2BWorkspaceContext);
  if (!value) throw new Error('useB2BWorkspace must be used within B2BWorkspaceProvider');
  return value;
}
