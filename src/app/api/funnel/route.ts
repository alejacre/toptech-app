import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { getConvexClient } from '@/lib/convex-client';
import { recordFunnelStepFromServer } from '@/lib/server/funnel-step';
import { withRateLimit } from '@/lib/api/with-rate-limit';
import { RATE_LIMITS } from '@/lib/constants/api';
import { isCrawlerUserAgent } from '@/lib/utils/crawler-user-agent';

/**
 * Cookie-less funnel beacon (audit CONV-01). The browser may only report a
 * pricing page view; every other step is recorded server-side where it
 * happens. Nothing identifying is sent or stored: the Convex counter keeps a
 * day, a step and a count, so it runs regardless of analytics consent. The
 * per-IP rate limit and the crawler filter keep the count honest.
 */
const schema = z.object({ step: z.literal('pricing_viewed') });

async function handler(request: NextRequest): Promise<Response> {
  let step: 'pricing_viewed';
  try {
    step = schema.parse(await request.json()).step;
  } catch {
    return new NextResponse(null, { status: 400 });
  }

  if (isCrawlerUserAgent(request.headers.get('user-agent'))) return new NextResponse(null, { status: 204 });

  await recordFunnelStepFromServer(getConvexClient(), step, '/api/funnel');
  return new NextResponse(null, { status: 204 });
}

export const POST = withRateLimit(handler, RATE_LIMITS.funnelBeacon);
