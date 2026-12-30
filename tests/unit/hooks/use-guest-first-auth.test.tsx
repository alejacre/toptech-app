import React from 'react';
import { renderHook } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  convexAuth: { isLoading: true, isAuthenticated: false },
  token: null as string | null,
}));

vi.mock('convex/react', () => ({ useConvexAuth: () => mocks.convexAuth }));
vi.mock('@convex-dev/auth/react', () => ({ useAuthToken: () => mocks.token }));

import { useGuestFirstAuth } from '@/hooks/use-guest-first-auth';
import { SessionPendingContext } from '@/lib/auth/session-source';

function renderAuth(pending?: boolean) {
  const wrapper =
    pending === undefined
      ? undefined
      : ({ children }: React.PropsWithChildren) => (
          <SessionPendingContext.Provider value={pending}>{children}</SessionPendingContext.Provider>
        );
  return renderHook(() => useGuestFirstAuth(), { wrapper }).result.current;
}

beforeEach(() => {
  mocks.convexAuth = { isLoading: true, isAuthenticated: false };
  mocks.token = null;
});

describe('useGuestFirstAuth', () => {
  it('is a guest from the first render without a session token', () => {
    expect(renderAuth()).toEqual({ isLoading: false, isAuthenticated: false, isSessionPending: false });
  });

  it('waits for Convex while a session token is confirmed', () => {
    mocks.token = 'jwt';
    expect(renderAuth()).toEqual({ isLoading: true, isAuthenticated: false, isSessionPending: false });
  });

  it('is authenticated once Convex confirms the session', () => {
    mocks.token = 'jwt';
    mocks.convexAuth = { isLoading: false, isAuthenticated: true };
    expect(renderAuth()).toEqual({ isLoading: false, isAuthenticated: true, isSessionPending: false });
  });

  it('reports a static page whose session the browser has not read yet', () => {
    // The guest view is still what renders, inside a SessionPendingGuard.
    expect(renderAuth(true)).toEqual({ isLoading: false, isAuthenticated: false, isSessionPending: true });
  });

  it('is never pending outside a static page', () => {
    expect(renderAuth(false).isSessionPending).toBe(false);
  });
});
