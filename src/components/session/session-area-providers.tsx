'use client';

import { useEffect, type ReactNode } from 'react';
import { useAuthToken, useConvexAuth as useConvexAuthSession } from '@convex-dev/auth/react';
import { ConvexClientProvider } from '@/lib/convex-provider';
import { setSessionHint } from '@/lib/auth/session-hint';
import { SessionPendingContext, type SessionSource } from '@/lib/auth/session-source';
import { LazyLayoutExtras } from '@/components/shared/lazy-layout-extras';

/**
 * Publishes whether the session is still pending (only where it is read in the browser)
 * and keeps the pre-paint session mark equal to the session Convex Auth settled on.
 */
function SessionState({ source, children }: { source: SessionSource; children: ReactNode }): React.ReactElement {
  const { isLoading } = useConvexAuthSession();
  const hasSession = useAuthToken() !== null;
  useEffect(() => {
    if (!isLoading) setSessionHint(hasSession);
  }, [isLoading, hasSession]);
  return (
    <SessionPendingContext.Provider value={source === 'client' && isLoading}>{children}</SessionPendingContext.Provider>
  );
}

/**
 * Everything below a Convex Auth provider in an area: the session state, the Convex
 * client and the site-wide extras (consent banner, analytics, badges) that query Convex.
 */
export function SessionAreaProviders({
  source,
  children,
}: {
  source: SessionSource;
  children: ReactNode;
}): React.ReactElement {
  return (
    <SessionState source={source}>
      <ConvexClientProvider>
        {children}
        <LazyLayoutExtras />
      </ConvexClientProvider>
    </SessionState>
  );
}
