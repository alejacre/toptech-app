'use client';

import { useState, type ComponentProps, type ReactNode } from 'react';
// Convex Auth's own `AuthProvider` (dist/react/client.js), which the package does not
// export: next.config.ts, tests/bun-preload.mjs and tsconfig.json resolve this name to the
// installed file, the one its exported hooks read. @convex-dev/auth is pinned (0.0.99);
// an upgrade must rerun tests/unit/lib/auth/browser-session-auth-provider.test.tsx and
// `bun run check:static-pages`.
import { AuthProvider } from 'convex-auth-internal/react-client';
import { storageWithoutStaleSession } from './session-hint';

// Convex Auth namespaces its storage by deployment, as ConvexAuthNextjsServerProvider does.
const STORAGE_NAMESPACE = process.env.NEXT_PUBLIC_CONVEX_URL ?? '';

type AuthClient = ComponentProps<typeof AuthProvider>['client'];
type AuthCall = AuthClient['authenticatedCall'];

/** Convex Auth's sign-in, refresh and sign-out calls, through the Next.js proxy at /api/auth (httpOnly cookies). */
const callAuthProxy: AuthCall = async (action, ...args) => {
  // Convex Auth passes its action by name ("auth:signIn"), as the library's Next.js client posts it.
  const response = await fetch('/api/auth', { method: 'POST', body: JSON.stringify({ action, args: args[0] }) });
  const body = (await response.json()) as { error?: string };
  if (response.status >= 400) throw new Error(body.error);
  return body;
};

const AUTH_PROXY_CLIENT: AuthClient = {
  authenticatedCall: callAuthProxy,
  unauthenticatedCall: callAuthProxy,
  verbose: false,
};

function replaceURL(url: string): void {
  window.history.replaceState({}, '', url);
}

/**
 * Convex Auth for statically rendered pages, adapted from the library's Next.js client
 * provider (dist/nextjs/client.js): the same /api/auth client and cookie-backed
 * refresh, but no server state (nothing was read on the server) and no `onChange`.
 * The library's `onChange` there is a Server Action that drops the Router Cache when
 * the session appears; on a static page finding the stored session would POST it on
 * every load, and a rejected call (a deploy skew, the network) would leave the session
 * pending forever. Before mounting, the stored session is dropped unless the session
 * cookie's companion says it still lives.
 */
export function BrowserSessionAuthProvider({ children }: { children: ReactNode }): React.ReactElement {
  // First render, before Convex Auth's mount effect reads storage. Server: no storage.
  const [storage] = useState(() =>
    typeof window === 'undefined' ? undefined : storageWithoutStaleSession(STORAGE_NAMESPACE),
  );

  return (
    <AuthProvider
      client={AUTH_PROXY_CLIENT}
      // Typed as required; the library checks for `undefined` (server render) itself.
      storage={storage as Storage | null}
      storageNamespace={STORAGE_NAMESPACE}
      replaceURL={replaceURL}
      // The proxy exchanges `?code=` before any page renders.
      shouldHandleCode={false}
    >
      {children}
    </AuthProvider>
  );
}
