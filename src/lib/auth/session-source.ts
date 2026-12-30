'use client';

import { createContext, useContext } from 'react';

/**
 * Where an area's Convex Auth session comes from: `server` when its layout read the
 * session cookie (known on the first render), `client` on statically rendered pages,
 * where the session is read from this browser's storage after hydration.
 */
export type SessionSource = 'server' | 'client';

/** True on a statically rendered page until Convex Auth has read this browser's session. */
export const SessionPendingContext = createContext(false);

export function useSessionPending(): boolean {
  return useContext(SessionPendingContext);
}
