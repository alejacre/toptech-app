import { redirect } from '@/i18n/navigation';
import { resolveLocale } from '@/lib/seo/localized-metadata';
import { getAuthedConvexClient } from '@/lib/server/convex-auth-client';
import { resolveAdminGate } from '@/lib/admin/server-gate';
import { api } from '../../../../../convex/_generated/api';

/**
 * Server gate for every admin route except `/admin/login`: unauthenticated
 * visitors go to the login flow, authenticated non-admins to the "not an
 * admin" screen. Runs before any admin component renders; the client-side
 * `AdminLayout` check remains as a live fallback when the session changes.
 */
export default async function AdminProtectedLayout({
  children,
  params,
}: {
  children: React.ReactNode;
  params: Promise<{ locale: string }>;
}) {
  const { locale: rawLocale } = await params;
  const locale = resolveLocale(rawLocale);

  const client = await getAuthedConvexClient();
  const user = client ? await client.query(api.users.currentUser, {}) : null;
  const decision = resolveAdminGate(user, client !== null);
  if (decision.kind === 'redirect') redirect({ href: decision.href, locale });

  return children;
}
