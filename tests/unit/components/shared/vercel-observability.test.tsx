import React from 'react';
import { render } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

type ReportedEvent = { type: string; url: string; route?: string };
type VercelProps = { beforeSend?: (event: ReportedEvent) => unknown };

const vercel = vi.hoisted(() => ({
  analytics: vi.fn<(props: VercelProps) => null>(() => null),
  speedInsights: vi.fn<(props: VercelProps) => null>(() => null),
}));
vi.mock('@vercel/analytics/next', () => ({ Analytics: vercel.analytics }));
vi.mock('@vercel/speed-insights/next', () => ({ SpeedInsights: vercel.speedInsights }));

import { VercelObservability } from '@/components/shared/vercel-observability';

const INBOUND_URL =
  'https://www.toptech.es/es/auth/signup?utm_source=newsletter&email=ana%40example.com&role=CTO&token=tok_placeholder';
const CLEANED_URL = 'https://www.toptech.es/es/auth/signup?utm_source=newsletter';

/** What Vercel would report: the event run through the configured hook, or untouched without one. */
function reported(props: VercelProps, event: ReportedEvent): unknown {
  return props.beforeSend ? props.beforeSend(event) : event;
}

describe('VercelObservability', () => {
  // A backstop for a URL that still carries ?email= when Vercel reports it.
  it('reports page views and web vitals without email, role or token query parameters', () => {
    render(<VercelObservability />);
    const [analyticsProps] = vercel.analytics.mock.calls[0];
    const [speedInsightsProps] = vercel.speedInsights.mock.calls[0];

    expect(reported(analyticsProps, { type: 'pageview', url: INBOUND_URL })).toEqual({
      type: 'pageview',
      url: CLEANED_URL,
    });
    expect(reported(speedInsightsProps, { type: 'vital', url: INBOUND_URL, route: '/[locale]/auth/signup' })).toEqual({
      type: 'vital',
      url: CLEANED_URL,
      route: '/[locale]/auth/signup',
    });
  });
});
