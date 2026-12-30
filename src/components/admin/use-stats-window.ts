'use client';

import { STATS_WINDOWS } from '@/lib/admin/stats-window';
import { oneOf, useQueryParam } from '@/hooks/use-query-param';

const isWindow = oneOf(STATS_WINDOWS.map(String));

/** The period (days) of a stats panel, 30 by default and kept in the URL under `key`. */
export function useStatsWindow(key: 'days' | 'funnel' | 'campaigns'): [number, (days: number) => void] {
  const [days, setDays] = useQueryParam(key, '30', isWindow);
  return [Number(days), (next) => setDays(String(next))];
}
