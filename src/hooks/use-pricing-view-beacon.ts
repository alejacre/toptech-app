import { useEffect, useRef } from 'react';

/**
 * Count one pricing page view in the first-party funnel (audit CONV-01).
 * Cookie-less and consent-free: `credentials: 'omit'` sends no cookies, the
 * body carries only the step, and nothing is stored on the device.
 */
export function usePricingViewBeacon(): void {
  const sent = useRef(false);

  useEffect(() => {
    if (sent.current) return;
    sent.current = true;
    fetch('/api/funnel', {
      method: 'POST',
      keepalive: true,
      credentials: 'omit',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ step: 'pricing_viewed' }),
    }).catch(() => {});
  }, []);
}
