import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { renderHook } from '@testing-library/react';
import { usePricingViewBeacon } from '@/hooks/use-pricing-view-beacon';

describe('usePricingViewBeacon (audit CONV-01)', () => {
  const fetchMock = vi.fn();

  beforeEach(() => {
    fetchMock.mockReset();
    fetchMock.mockResolvedValue(new Response(null, { status: 204 }));
    vi.stubGlobal('fetch', fetchMock);
  });
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('reports one anonymous pricing view per mount, with no identifiers in the body', () => {
    const { rerender } = renderHook(() => usePricingViewBeacon());
    rerender();
    rerender();

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe('/api/funnel');
    expect(init).toMatchObject({ method: 'POST', keepalive: true, credentials: 'omit' });
    expect(JSON.parse(init.body as string)).toEqual({ step: 'pricing_viewed' });
  });

  it('never throws when the beacon fails', () => {
    fetchMock.mockRejectedValueOnce(new Error('offline'));
    expect(() => renderHook(() => usePricingViewBeacon())).not.toThrow();
  });
});
