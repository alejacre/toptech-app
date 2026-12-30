'use client';

import { useSearchParams } from 'next/navigation';
import { useLocale } from 'next-intl';
import { usePathname } from '@/i18n/navigation';
import { localizedPath, resolveLocale } from '@/i18n/locales';

/**
 * Locale-prefixed path + query of the page the guest is looking at, so the
 * auth pages can send them straight back after login instead of to /roadmap.
 * Returns undefined on the landing page, which is never a useful destination.
 * Callers pass it through `getAuthNavigationHref`, which leaves email query
 * parameters out of the link.
 */
export function useCurrentLocationRedirect(): string | undefined {
  const pathname = usePathname();
  const locale = useLocale();
  const searchParams = useSearchParams();
  const query = searchParams?.toString();
  if (!pathname || pathname === '/') return undefined;
  const path = localizedPath(resolveLocale(locale), pathname);
  return query ? `${path}?${query}` : path;
}
