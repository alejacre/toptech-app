import { NextRequest, NextResponse } from 'next/server';
import { getConvexClient } from '@/lib/convex-client';
import { api } from '../../../../convex/_generated/api';
import { withRateLimit } from '@/lib/api/with-rate-limit';
import { RATE_LIMITS } from '@/lib/constants/api';
import { isCrawlerUserAgent } from '@/lib/utils/crawler-user-agent';
import { isInjectedViolation, parseCspReports } from '@/lib/csp-report';

/**
 * CSP violation reports. Browsers post here from `report-uri` (legacy
 * `application/csp-report`, one report per request) and `report-to`
 * (Reporting API `application/reports+json`, a batch). Each violation lands in
 * `errorLogs` under feature `csp`, so blocks by the enforced policy stay
 * observable.
 *
 * Reports are attacker-controlled input: every field is bounded, URLs are cut
 * down to origin + path (no query strings, no fragments) and only an allowlist
 * of fields is persisted. Bridge-gated like `/api/error-log`.
 */
const MAX_BODY_BYTES = 64 * 1024;

async function handler(request: NextRequest) {
  let payload: unknown;
  try {
    const raw = await request.text();
    if (raw.length > MAX_BODY_BYTES) return new NextResponse(null, { status: 400 });
    payload = JSON.parse(raw);
  } catch {
    return new NextResponse(null, { status: 400 });
  }

  const violations = parseCspReports(payload);
  if (!violations) return new NextResponse(null, { status: 400 });

  // Crawlers and headless fetchers run stale bundles and odd extensions; their
  // violations are noise. Accept so they do not retry, drop.
  const userAgent = request.headers.get('user-agent');
  if (isCrawlerUserAgent(userAgent)) return new NextResponse(null, { status: 204 });

  const browserInfo = {
    userAgent: userAgent || 'unknown',
    platform: 'unknown',
    language: request.headers.get('accept-language')?.split(',')[0] || 'unknown',
    viewportWidth: 0,
    viewportHeight: 0,
  };

  try {
    const convex = getConvexClient();
    // See `isInjectedViolation`: noise that would hide real blocks in the digest.
    for (const violation of violations.filter((v) => !isInjectedViolation(v))) {
      await convex.mutation(api.errorLogs.submit, {
        bridgeSecret: process.env.STRIPE_WEBHOOK_BRIDGE_SECRET,
        feature: 'csp',
        errorType: 'csp_violation',
        phase: 'report',
        errorMessage: `${violation.effectiveDirective} blocked ${violation.blockedUri}`.slice(0, 2000),
        errorStack: JSON.stringify(violation).slice(0, 5000),
        browserInfo,
        pageUrl: violation.documentUri,
      });
    }
  } catch (error) {
    // The browser cannot act on a failure and must not retry; keep the signal
    // in server logs only, never a 500 with details back to the client.
    console.error('CSP report persistence failed:', error);
  }

  return new NextResponse(null, { status: 204 });
}

export const POST = withRateLimit(handler, RATE_LIMITS.cspReport);
