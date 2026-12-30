import { renderHook } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

const useQueries = vi.fn((_queries: Record<string, unknown>) => ({}) as Record<string, unknown>);
vi.mock('convex/react', () => ({ useQueries: (q: Record<string, unknown>) => useQueries(q) }));

import { useAdminNavBadges } from '@/components/admin/use-admin-nav-badges';

describe('useAdminNavBadges', () => {
  it('passes the same queries object on every render so Convex does not resubscribe in a loop', () => {
    const { rerender } = renderHook(({ enabled }) => useAdminNavBadges(enabled), { initialProps: { enabled: true } });
    rerender({ enabled: true });
    rerender({ enabled: true });
    const objects = useQueries.mock.calls.map(([q]) => q);
    expect(objects.length).toBeGreaterThanOrEqual(3);
    expect(new Set(objects).size).toBe(1);
  });

  it('returns no badges when the count query fails', () => {
    useQueries.mockReturnValueOnce({ badges: new Error('boom') });
    const { result } = renderHook(() => useAdminNavBadges(true));
    expect(result.current).toEqual({});
  });
});
