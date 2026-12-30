import { describe, it, expect, vi, beforeEach } from 'vitest';
import { renderHook } from '@testing-library/react';

const { mockUseQuery, mockUseConvexAuth } = vi.hoisted(() => ({
  mockUseQuery: vi.fn(),
  mockUseConvexAuth: vi.fn(),
}));

vi.mock('convex/react', () => ({
  useQuery: mockUseQuery,
  useConvexAuth: mockUseConvexAuth,
}));

vi.mock('../../../convex/_generated/api', () => ({
  api: { billing: { getMyEntitlements: 'billing:getMyEntitlements' } },
}));

import { useEntitlements, useFeatureRemaining } from '@/hooks/use-entitlements';

describe('useEntitlements', () => {
  beforeEach(() => {
    mockUseQuery.mockReset();
    mockUseConvexAuth.mockReset();
  });

  it('passes "skip" to useQuery when not authenticated', () => {
    mockUseConvexAuth.mockReturnValue({ isAuthenticated: false, isLoading: false });
    mockUseQuery.mockReturnValue(undefined);
    renderHook(() => useEntitlements());
    expect(mockUseQuery).toHaveBeenCalledWith(expect.anything(), 'skip');
  });

  it('passes empty args to useQuery when authenticated', () => {
    mockUseConvexAuth.mockReturnValue({ isAuthenticated: true, isLoading: false });
    mockUseQuery.mockReturnValue(undefined);
    renderHook(() => useEntitlements());
    expect(mockUseQuery).toHaveBeenCalledWith(expect.anything(), {});
  });

  it('returns the Convex query result', () => {
    const entitlements = { tier: 'pro', remainingByFeature: { cvRoast: 5 } };
    mockUseConvexAuth.mockReturnValue({ isAuthenticated: true, isLoading: false });
    mockUseQuery.mockReturnValue(entitlements);

    const { result } = renderHook(() => useEntitlements());
    expect(result.current).toEqual(entitlements);
  });
});

describe('useFeatureRemaining', () => {
  beforeEach(() => {
    mockUseQuery.mockReset();
    mockUseConvexAuth.mockReset();
  });

  it('returns null for UI keys with no billing mapping (jobTracker, profile, resources)', () => {
    mockUseConvexAuth.mockReturnValue({ isAuthenticated: true, isLoading: false });
    mockUseQuery.mockReturnValue({ remainingByFeature: {} });

    const { result: jobTracker } = renderHook(() => useFeatureRemaining('jobTracker'));
    const { result: profile } = renderHook(() => useFeatureRemaining('profile'));
    const { result: resources } = renderHook(() => useFeatureRemaining('resources'));

    expect(jobTracker.current).toBe(null);
    expect(profile.current).toBe(null);
    expect(resources.current).toBe(null);
  });

  it('returns undefined while entitlements are still loading', () => {
    mockUseConvexAuth.mockReturnValue({ isAuthenticated: true, isLoading: false });
    mockUseQuery.mockReturnValue(undefined);

    const { result } = renderHook(() => useFeatureRemaining('cv'));
    expect(result.current).toBeUndefined();
  });

  it('returns the remaining count for known UI keys', () => {
    mockUseConvexAuth.mockReturnValue({ isAuthenticated: true, isLoading: false });
    mockUseQuery.mockReturnValue({
      remainingByFeature: {
        cvRoast: 3,
        salary: 7,
        linkedin: 1,
        mockInterview: 0,
        coverLetter: 42,
        resumeBuilder: 2,
      },
    });

    expect(renderHook(() => useFeatureRemaining('cv')).result.current).toBe(3);
    expect(renderHook(() => useFeatureRemaining('salary')).result.current).toBe(7);
    expect(renderHook(() => useFeatureRemaining('linkedin')).result.current).toBe(1);
    expect(renderHook(() => useFeatureRemaining('interview')).result.current).toBe(0);
    expect(renderHook(() => useFeatureRemaining('coverLetter')).result.current).toBe(42);
    expect(renderHook(() => useFeatureRemaining('resume')).result.current).toBe(2);
  });
});
