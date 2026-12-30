import { useConvexAuth, useQuery } from 'convex/react';
import { api } from '../../convex/_generated/api';

/**
 * The signed-in user's running or next timed licence. The server decides its
 * phase; a scheduled patch at the start and the end of the window makes the
 * query recompute, so the shell moves with the licence without a client timer.
 */
export function useTimedLicense() {
  const { isAuthenticated } = useConvexAuth();
  const license = useQuery(api.timedLicenses.myActiveOrUpcomingLicense, isAuthenticated ? {} : 'skip');
  if (!license) return null;
  return { name: license.name, startsAt: license.startsAt, endsAt: license.endsAt, phase: license.state };
}
