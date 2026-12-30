'use client';

import { useConvexAuth, useQuery } from 'convex/react';
import { api } from '../../convex/_generated/api';

export function useCurrentUser() {
  const { isLoading: authLoading, isAuthenticated } = useConvexAuth();
  const user = useQuery(api.users.currentUser, isAuthenticated ? {} : 'skip');

  return {
    isLoading: authLoading || (isAuthenticated && user === undefined),
    isAuthenticated,
    user: user ?? null,
  };
}
