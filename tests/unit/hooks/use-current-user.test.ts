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
  api: { users: { currentUser: 'users:currentUser' } },
}));

import { useCurrentUser } from '@/hooks/use-current-user';

describe('useCurrentUser', () => {
  beforeEach(() => {
    mockUseQuery.mockReset();
    mockUseConvexAuth.mockReset();
  });

  it('isLoading=true while auth is loading', () => {
    mockUseConvexAuth.mockReturnValue({ isLoading: true, isAuthenticated: false });
    mockUseQuery.mockReturnValue(undefined);

    const { result } = renderHook(() => useCurrentUser());
    expect(result.current.isLoading).toBe(true);
    expect(result.current.isAuthenticated).toBe(false);
    expect(result.current.user).toBe(null);
  });

  it('isLoading=true when authenticated but user query is still loading', () => {
    mockUseConvexAuth.mockReturnValue({ isLoading: false, isAuthenticated: true });
    mockUseQuery.mockReturnValue(undefined);

    const { result } = renderHook(() => useCurrentUser());
    expect(result.current.isLoading).toBe(true);
    expect(result.current.isAuthenticated).toBe(true);
  });

  it('isAuthenticated=false and user=null when unauthenticated', () => {
    mockUseConvexAuth.mockReturnValue({ isLoading: false, isAuthenticated: false });
    mockUseQuery.mockReturnValue(undefined);

    const { result } = renderHook(() => useCurrentUser());
    expect(result.current.isLoading).toBe(false);
    expect(result.current.isAuthenticated).toBe(false);
    expect(result.current.user).toBe(null);
    // When unauthenticated, useQuery should have been called with 'skip'
    expect(mockUseQuery).toHaveBeenCalledWith(expect.anything(), 'skip');
  });

  it('returns the user and not loading once the query resolves', () => {
    const user = { _id: 'u1', email: 'a@b.com', name: 'Alice' };
    mockUseConvexAuth.mockReturnValue({ isLoading: false, isAuthenticated: true });
    mockUseQuery.mockReturnValue(user);

    const { result } = renderHook(() => useCurrentUser());
    expect(result.current.isLoading).toBe(false);
    expect(result.current.isAuthenticated).toBe(true);
    expect(result.current.user).toBe(user);
  });

  it('normalizes user=null when the query explicitly returned null', () => {
    mockUseConvexAuth.mockReturnValue({ isLoading: false, isAuthenticated: true });
    mockUseQuery.mockReturnValue(null);

    const { result } = renderHook(() => useCurrentUser());
    // isLoading is false because user is not undefined anymore (it's null)
    expect(result.current.isLoading).toBe(false);
    expect(result.current.user).toBe(null);
  });
});
