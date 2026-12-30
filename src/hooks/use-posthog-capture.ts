'use client';

import { useCallback, useEffect } from 'react';
import { useLocale } from 'next-intl';
import { getCookieConsent } from '@/lib/consent';
import { loadPostHog } from '@/lib/posthog-lazy';

export type CtaLocation =
  | 'hero'
  | 'hero_price_anchor'
  | 'hero_video'
  | 'cta_break'
  | 'vsl'
  | 'floating_cta'
  | 'cta_section'
  | 'cta_section_diagnostic'
  | 'how_it_works'
  | 'pricing_card'
  | 'pricing_view_all'
  | 'pricing_extra_session'
  | 'pricing_enterprise'
  | 'navbar';

export function usePostHogCapture() {
  const locale = useLocale();

  // Warm the module for visitors who already accepted, off the critical path, so a
  // CTA that leaves the site (checkout) does not lose its event to the load.
  useEffect(() => {
    if (getCookieConsent()?.analytics) void loadPostHog();
  }, []);

  const captureWithConsent = useCallback((event: string, properties?: Record<string, unknown>) => {
    if (!getCookieConsent()?.analytics) return;
    void loadPostHog().then(({ initPostHog, setOptIn, capture }) => {
      // Consent may have been withdrawn while the module loaded: never opt back in.
      if (!getCookieConsent()?.analytics || !initPostHog()) return;
      setOptIn(true);
      capture(event, properties);
    });
  }, []);

  const captureEvent = useCallback(
    (event: string, properties?: Record<string, unknown>) => {
      captureWithConsent(event, { locale, ...properties });
    },
    [captureWithConsent, locale],
  );

  const captureCta = useCallback(
    (location: CtaLocation, properties?: Record<string, unknown>) => {
      captureWithConsent('cta_click', { locale, location, ...properties });
    },
    [captureWithConsent, locale],
  );

  return { captureEvent, captureCta, locale };
}
