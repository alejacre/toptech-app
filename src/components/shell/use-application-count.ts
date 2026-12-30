'use client';

import { useConvexAuth, useQuery } from 'convex/react';
import { api } from '../../../convex/_generated/api';

/** Open (not closed) applications, shown next to the Candidaturas nav entry. */
export function useApplicationCount(): number | undefined {
  const { isAuthenticated } = useConvexAuth();
  return useQuery(api.jobApplications.getMyOpenCount, isAuthenticated ? {} : 'skip') ?? undefined;
}
