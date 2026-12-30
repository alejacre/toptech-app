'use client';

import { useEffect, useRef } from 'react';
// The pageview records the URL as served, locale prefix included, so this reads Next's pathname.
// eslint-disable-next-line @typescript-eslint/no-restricted-imports
import { usePathname, useSearchParams } from 'next/navigation';
import { useLocale } from 'next-intl';
import { stripLocalePrefix } from '@/i18n/locales';
import { getCookieConsent, subscribeCookieConsent } from '@/lib/consent';
import { withoutViewParams } from '@/lib/view-params';
import { initPostHog, setOptIn, capture } from '@/lib/posthog';

/** The landing in any locale (`/`, `/en`, `/en/`). */
function isLandingPath(pathname: string): boolean {
  return stripLocalePrefix(pathname) === '/';
}

export function PostHogProvider() {
  const pathname = usePathname();
  const search = useSearchParams();
  const locale = useLocale();
  const lastPathRef = useRef<string | null>(null);

  // Init + consent gating
  useEffect(() => {
    const consent = getCookieConsent();
    if (consent?.analytics) {
      const ph = initPostHog();
      if (ph) setOptIn(true);
    }

    return subscribeCookieConsent((next) => {
      if (next?.analytics) {
        const ph = initPostHog();
        if (ph) setOptIn(true);
      } else {
        setOptIn(false);
      }
    });
  }, []);

  // Pageview + landing_view
  useEffect(() => {
    if (!pathname) return;
    const query = withoutViewParams(search?.toString() ?? '');
    const fullPath = query ? `${pathname}?${query}` : pathname;
    if (lastPathRef.current === fullPath) return;
    lastPathRef.current = fullPath;

    capture('$pageview', { $current_url: window.location.href, locale });
    if (isLandingPath(pathname)) {
      capture('landing_view', { locale, path: pathname });
    }
  }, [pathname, search, locale]);

  return null;
}
