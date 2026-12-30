import { ClientSessionProviders } from '@/components/session/client-session-providers';

/**
 * The marketing pages read no cookie on the server, so they are prerendered per
 * locale and served from the CDN; the session is read in the browser.
 */
export default function PublicLayout({ children }: { children: React.ReactNode }): React.ReactElement {
  return <ClientSessionProviders>{children}</ClientSessionProviders>;
}
