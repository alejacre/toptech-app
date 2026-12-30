'use client';

import { useTrackEvent } from '@/hooks/use-track-event';

export function FunnelTracker() {
  useTrackEvent();
  return null;
}
