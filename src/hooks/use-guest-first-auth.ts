import { useConvexAuth } from 'convex/react';
import { useAuthToken } from '@convex-dev/auth/react';
import { useSessionPending } from '@/lib/auth/session-source';

export interface GuestFirstAuth {
  isLoading: boolean;
  isAuthenticated: boolean;
  /**
   * True only on a statically rendered page until Convex Auth has read this browser's
   * session (the server HTML and the first render). The page then renders its guest
   * view inside a `SessionPendingGuard`, so a signed-in browser sees a placeholder.
   */
  isSessionPending: boolean;
}

/**
 * `useConvexAuth`, except that a visitor without a session token is a guest
 * from the first render. Where the layout read the session cookie, the token
 * is known on the server and on hydration alike: guests and crawlers get the
 * guest view in the server HTML instead of a spinner, while a signed-in
 * session still waits for Convex to confirm it. On a static page the session is
 * pending until the browser has read it (`isSessionPending`), and the guest view
 * is the server HTML.
 */
export function useGuestFirstAuth(): GuestFirstAuth {
  const { isLoading, isAuthenticated } = useConvexAuth();
  const hasSession = useAuthToken() !== null;
  const isSessionPending = useSessionPending();
  return { isLoading: isLoading && hasSession, isAuthenticated, isSessionPending };
}
