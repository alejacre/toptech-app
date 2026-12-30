'use client';

import { useEffect } from 'react';
import clarity from '@microsoft/clarity';
import { getCookieConsent, subscribeCookieConsent } from '@/lib/consent';

// Once per page load, not per mount: the extras remount when navigation crosses route groups.
let initialized = false;

export function ClarityScript() {
  useEffect(() => {
    const id = process.env.NEXT_PUBLIC_CLARITY_ID;
    if (!id) return;

    // Clarity has no hook to filter what it records: it relies on the proxy
    // stripping email parameters from page navigations. Not covered: an address
    // a client-side (RSC) navigation puts in the URL, or one shown on the page.
    const start = () => {
      if (!initialized) {
        clarity.init(id);
        initialized = true;
      }
      clarity.consent(true);
    };

    const revoke = () => {
      if (initialized) {
        clarity.consent(false);
      }
    };

    const consent = getCookieConsent();
    if (consent?.analytics) start();

    return subscribeCookieConsent((next) => {
      if (next?.analytics) start();
      else revoke();
    });
  }, []);

  return null;
}
