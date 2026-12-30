'use client';

import { useEffect, useEffectEvent, useState } from 'react';
import Script from 'next/script';
import { useConvexAuth } from 'convex/react';
import { useAuthActions } from '@convex-dev/auth/react';
import { useLocale } from 'next-intl';
import { useRouter } from '@/i18n/navigation';
import { useCookieCategory } from '@/lib/consent';
import { usePostHogCapture } from '@/hooks/use-posthog-capture';
import { markSignupPending } from '@/lib/auth/signup-pending';

/** The slice of the Google Identity Services API this component uses. */
interface GoogleAccountsId {
  initialize(config: {
    client_id: string;
    callback: (response: { credential: string }) => void;
    auto_select?: boolean;
    cancel_on_tap_outside?: boolean;
    context?: 'signin' | 'signup' | 'use';
    itp_support?: boolean;
  }): void;
  prompt(): void;
  cancel(): void;
}

declare global {
  interface Window {
    google?: { accounts: { id: GoogleAccountsId } };
  }
}

const GIS_SCRIPT_URL = 'https://accounts.google.com/gsi/client';

/**
 * Google One Tap prompt for signed-out visitors ("Continue as ..." in the
 * top-right corner on Chromium; ITP browsers get Google's popup flow).
 *
 * Renders nothing unless `NEXT_PUBLIC_GOOGLE_ONE_TAP_CLIENT_ID` is set (it must
 * equal the Convex `AUTH_GOOGLE_ID`) and the Convex backend has
 * `GOOGLE_ONE_TAP_ENABLED=true`; see convex/lib/googleOneTap.ts.
 */
export function GoogleOneTap() {
  const clientId = process.env.NEXT_PUBLIC_GOOGLE_ONE_TAP_CLIENT_ID;
  const { isLoading, isAuthenticated } = useConvexAuth();
  // GIS talks to accounts.google.com and sets the `g_state` cookie as soon as it
  // loads, so it waits for the "preferences" cookie category.
  const hasConsent = useCookieCategory('preferences');
  const { signIn } = useAuthActions();
  const router = useRouter();
  const locale = useLocale();
  const { captureEvent } = usePostHogCapture();

  const active = Boolean(clientId) && hasConsent && !isLoading && !isAuthenticated;
  // next/script calls the first mount's `onReady` when the download finishes,
  // even if the prompt is no longer wanted, so it only records readiness and
  // the effect below decides whether to prompt.
  const [gisReady, setGisReady] = useState(false);

  const onCredential = useEffectEvent(async (credential: string) => {
    markSignupPending('google_one_tap');
    captureEvent('login_started', { method: 'google_one_tap' });
    try {
      await signIn('google-one-tap', { credential });
    } catch {
      // Rejected (e.g. an unverified Google email): the login page offers
      // every other method.
    }
    // The login shell forwards signed-in users by onboarding state, exactly as
    // after any other sign-in.
    router.replace('/auth/login');
  });

  // Close the prompt when the visitor signs in elsewhere, revokes consent, or
  // leaves the page.
  useEffect(() => {
    const gis = window.google?.accounts.id;
    if (!active || !gisReady || !clientId || !gis) return;
    gis.initialize({
      client_id: clientId,
      callback: ({ credential }) => void onCredential(credential),
      auto_select: false,
      cancel_on_tap_outside: true,
      context: 'signin',
      itp_support: true,
    });
    gis.prompt();
    return () => gis.cancel();
  }, [active, gisReady, clientId]);

  if (!active) return null;

  return (
    <Script src={`${GIS_SCRIPT_URL}?hl=${locale}`} strategy="afterInteractive" onReady={() => setGisReady(true)} />
  );
}
