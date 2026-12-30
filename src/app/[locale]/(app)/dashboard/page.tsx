import { redirect } from '@/i18n/navigation';
import { resolveLocale } from '@/i18n/locales';

/** The old dashboard URL; the signed-in home is /job-search. */
export default async function DashboardRedirect({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  redirect({ href: '/job-search', locale: resolveLocale(locale) });
}
