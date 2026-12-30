import { ServerSessionProviders } from '@/components/session/server-session-providers';

/**
 * Public pages that need the session on the server render: the auth pages (an OAuth
 * sign-in lands here and must store its session before going on), the MCP OAuth
 * consent and the license redeem link. Dynamic by design.
 */
export default function SessionLayout({ children }: { children: React.ReactNode }): React.ReactElement {
  return <ServerSessionProviders>{children}</ServerSessionProviders>;
}
