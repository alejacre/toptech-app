import { useCallback, useEffect } from 'react';
import { useConvexAuth, useMutation } from 'convex/react';
import { api } from '../../convex/_generated/api';
import { setFunnelTracker, type FunnelEvent, type FunnelFeature } from '@/lib/analytics';

export function useTrackEvent() {
  const track = useMutation(api.featureEvents.track);
  const { isAuthenticated } = useConvexAuth();

  // Enumerated values only, signed-in only: featureEvents stores no free text
  // and rejects anonymous calls. The anonymous conversion funnel
  // is convex/funnelCounts.ts.
  const tracker = useCallback(
    (feature: FunnelFeature, event: FunnelEvent) => {
      if (!isAuthenticated) return;
      track({ feature, event, source: 'web' }).catch((e) => console.warn('Event tracking failed:', e));
    },
    [track, isAuthenticated],
  );

  // Register as the global funnel tracker for the analytics module
  useEffect(() => {
    setFunnelTracker(tracker);
    return () => setFunnelTracker(null);
  }, [tracker]);

  return tracker;
}
