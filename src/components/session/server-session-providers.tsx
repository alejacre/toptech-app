import type { ReactNode } from 'react';
import { ConvexAuthNextjsServerProvider } from '@convex-dev/auth/nextjs/server';
import { SessionAreaProviders } from './session-area-providers';

/**
 * Convex for areas that need the session on the server render (the app, admin, B2B
 * and the auth pages an OAuth sign-in returns to). Reading the session cookie makes
 * every page below it dynamic.
 */
export function ServerSessionProviders({ children }: { children: ReactNode }): React.ReactElement {
  return (
    <ConvexAuthNextjsServerProvider>
      <SessionAreaProviders source="server">{children}</SessionAreaProviders>
    </ConvexAuthNextjsServerProvider>
  );
}
