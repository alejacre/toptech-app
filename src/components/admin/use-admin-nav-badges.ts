'use client';

import { useMemo } from 'react';
import { useQueries } from 'convex/react';
import { api } from '../../../convex/_generated/api';
import type { AdminNavBadges } from './admin-navigation';

const NO_BADGES: AdminNavBadges = {};

type QueryRequests = Parameters<typeof useQueries>[0];

/**
 * Pending counts for the admin menu. `useQueries` hands back an Error instead
 * of throwing, so a failed count hides the badges and never the navigation.
 * Runs only for admins: the query refuses everyone else.
 */
export function useAdminNavBadges(enabled: boolean): AdminNavBadges {
  // `useQueries` re-subscribes whenever the object identity changes, so it must be memoized.
  const queries = useMemo(
    (): QueryRequests => (enabled ? { badges: { query: api.admin.navBadges, args: {} } } : {}),
    [enabled],
  );
  const { badges } = useQueries(queries);
  if (!badges || badges instanceof Error) return NO_BADGES;
  return badges as AdminNavBadges;
}
