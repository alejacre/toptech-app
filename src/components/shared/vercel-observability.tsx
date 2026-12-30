'use client';

import { Analytics } from '@vercel/analytics/next';
import { SpeedInsights } from '@vercel/speed-insights/next';
import { withoutSensitiveParams } from '@/lib/privacy/analytics-url';

// The proxy strips email parameters from page navigations only; page views
// from client-side (RSC) navigations, and `?role=` / `?token=`, are cleaned here.
function dropSensitiveParams<Event extends { url: string }>(event: Event): Event {
  return { ...event, url: withoutSensitiveParams(event.url) };
}

/**
 * Vercel Web Analytics and Speed Insights, in a client component: `beforeSend`
 * is a function a server layout cannot pass.
 */
export function VercelObservability() {
  return (
    <>
      <Analytics beforeSend={dropSensitiveParams} />
      <SpeedInsights beforeSend={dropSensitiveParams} />
    </>
  );
}
