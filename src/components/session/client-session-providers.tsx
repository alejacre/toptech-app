'use client';

import type { ReactNode } from 'react';
import { BrowserSessionAuthProvider } from '@/lib/auth/browser-session-auth-provider';
import { SessionAreaProviders } from './session-area-providers';

/**
 * Convex for statically rendered pages: no cookie is read on the server, so the page
 * can be prerendered and served from the CDN; the session is read in the browser.
 */
export function ClientSessionProviders({ children }: { children: ReactNode }): React.ReactElement {
  return (
    <BrowserSessionAuthProvider>
      <SessionAreaProviders source="client">{children}</SessionAreaProviders>
    </BrowserSessionAuthProvider>
  );
}
