import { redirect } from '@/i18n/navigation';
import { resolveLocale } from '@/i18n/locales';
import { ProfileHub } from './_components/profile-hub';

/**
 * /profile is the list of profile subpages. Stripe returns from before the
 * split (`?billing=success&session_id=…`, `?billing=cancel`) land on the plan.
 */
export default async function ProfilePage({
  params,
  searchParams,
}: {
  params: Promise<{ locale: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const query = await searchParams;
  if (query.billing !== undefined) {
    const { locale } = await params;
    const forwarded = new URLSearchParams();
    for (const [key, value] of Object.entries(query)) {
      for (const item of Array.isArray(value) ? value : value === undefined ? [] : [value]) forwarded.append(key, item);
    }
    redirect({ href: `/profile/plan?${forwarded.toString()}`, locale: resolveLocale(locale) });
  }
  return <ProfileHub />;
}
