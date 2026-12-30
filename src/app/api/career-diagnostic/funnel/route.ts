import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { withRateLimit } from '@/lib/api/with-rate-limit';
import { RATE_LIMITS } from '@/lib/constants/api';
import { getConvexClient } from '@/lib/convex-client';
import { DIAGNOSTIC_FORMS } from '@/lib/career-diagnostic/engine';
import { DIAGNOSTIC_FUNNEL_STEPS } from '@/lib/career-diagnostic/fields';
import { isCareerDiagnosticEnabled } from '@/lib/career-diagnostic/flag';
import { diagnosticOriginSchema } from '@/lib/career-diagnostic/submission';
import { isCrawlerUserAgent } from '@/lib/utils/crawler-user-agent';
import { api } from '../../../../../convex/_generated/api';

/** Only a step, the form and the visit's campaign: nothing that identifies the person. */
const schema = z.object({
  step: z.enum(DIAGNOSTIC_FUNNEL_STEPS),
  formVersion: z.string().refine((version) => Object.hasOwn(DIAGNOSTIC_FORMS, version)),
  origin: diagnosticOriginSchema,
});

/**
 * Career diagnostic funnel beacon: the page reports when someone starts and
 * when they answer the last question. Anonymous daily counters per source
 * (convex/diagnosticFunnel.ts), so it runs regardless of analytics consent;
 * the per-IP rate limit and the crawler filter keep the count honest.
 */
async function handler(request: NextRequest): Promise<Response> {
  const parsed = schema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return new NextResponse(null, { status: 400 });
  if (isCrawlerUserAgent(request.headers.get('user-agent'))) return new NextResponse(null, { status: 204 });

  try {
    await getConvexClient().mutation(api.diagnosticFunnel.record, {
      bridgeSecret: process.env.STRIPE_WEBHOOK_BRIDGE_SECRET,
      ...parsed.data,
    });
  } catch (error) {
    console.error('Diagnostic funnel beacon failed:', error instanceof Error ? error.message : String(error));
  }
  return new NextResponse(null, { status: 204 });
}

const rateLimited = withRateLimit(handler, RATE_LIMITS.diagnosticFunnelBeacon);

export async function POST(request: NextRequest) {
  if (!isCareerDiagnosticEnabled()) return new NextResponse(null, { status: 404 });
  return rateLimited(request);
}
