import { describe, it, expect, vi } from 'vitest';
import { renderHook, act } from '@testing-library/react';

const mockTrack = vi.fn().mockResolvedValue(undefined);
const auth = { isAuthenticated: true, isLoading: false };

vi.mock('convex/react', () => ({
  useMutation: () => mockTrack,
  useConvexAuth: () => auth,
}));

vi.mock('../../../convex/_generated/api', () => ({
  api: { featureEvents: { track: 'featureEvents:track' } },
}));

vi.mock('@/lib/analytics', () => ({
  setFunnelTracker: vi.fn(),
}));

import { useTrackEvent } from '@/hooks/use-track-event';
import { setFunnelTracker } from '@/lib/analytics';

describe('useTrackEvent', () => {
  it('should return a tracker function', () => {
    const { result } = renderHook(() => useTrackEvent());
    expect(typeof result.current).toBe('function');
  });

  it('sends only the enumerated feature, event and web source (no free-text metadata)', () => {
    const { result } = renderHook(() => useTrackEvent());

    act(() => {
      result.current('cvRoast', 'started');
    });

    expect(mockTrack).toHaveBeenCalledWith({ feature: 'cvRoast', event: 'started', source: 'web' });
  });

  it('does not call Convex for signed-out visitors (the mutation is signed-in only)', () => {
    mockTrack.mockClear();
    auth.isAuthenticated = false;
    const { result } = renderHook(() => useTrackEvent());
    act(() => {
      result.current('cvRoast', 'started');
    });
    auth.isAuthenticated = true;
    expect(mockTrack).not.toHaveBeenCalled();
  });

  it('should register as global funnel tracker on mount', () => {
    renderHook(() => useTrackEvent());
    expect(setFunnelTracker).toHaveBeenCalledWith(expect.any(Function));
  });

  it('should deregister funnel tracker on unmount', () => {
    const { unmount } = renderHook(() => useTrackEvent());
    unmount();
    expect(setFunnelTracker).toHaveBeenCalledWith(null);
  });

  it('should not throw if track mutation rejects', () => {
    mockTrack.mockRejectedValueOnce(new Error('network'));
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const { result } = renderHook(() => useTrackEvent());

    expect(() => {
      act(() => {
        result.current('cvRoast', 'error');
      });
    }).not.toThrow();

    warnSpy.mockRestore();
  });
});
