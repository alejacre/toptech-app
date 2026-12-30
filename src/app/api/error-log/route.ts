import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { getConvexClient } from '@/lib/convex-client';
import { getAuthedConvexClient } from '@/lib/server/convex-auth-client';
import { api } from '../../../../convex/_generated/api';
import { withRateLimit } from '@/lib/api/with-rate-limit';
import { ERROR_LOG_KEY_PATTERN, ERROR_LOG_LIMITS } from '@/lib/constants/validation';
import { isCrawlerUserAgent } from '@/lib/utils/crawler-user-agent';
import { withoutSensitiveParams } from '@/lib/privacy/analytics-url';

/**
 * Client error reports. The only writer of `errorLogs.submit` (bridge-gated):
 * browsers post here so the IP rate limit applies. No email, CV text, CV file
 * or file name is accepted; when the reporter is signed in, the call carries
 * the session so Convex records the account ID itself. The page URL (sent or
 * the Referer) is stored without role, token or email query parameters.
 */
const browserInfoSchema = z.object({
  userAgent: z.string().max(500),
  platform: z.string().max(100),
  language: z.string().max(50),
  viewportWidth: z.number().int().nonnegative(),
  viewportHeight: z.number().int().nonnegative(),
  deviceMemory: z.number().optional(),
  hardwareConcurrency: z.number().optional(),
  connectionType: z.string().max(50).optional(),
});

const errorLogSchema = z.object({
  feature: z.string().regex(ERROR_LOG_KEY_PATTERN),
  errorType: z.string().min(1).max(100).default('render_error'),
  errorMessage: z.string().min(1).max(ERROR_LOG_LIMITS.message),
  errorStack: z.string().max(ERROR_LOG_LIMITS.stack).optional(),
  phase: z.string().regex(ERROR_LOG_KEY_PATTERN),
  cvFileSize: z.number().int().nonnegative().optional(),
  cvFileType: z.string().max(100).optional(),
  cvContentLength: z.number().int().nonnegative().optional(),
  brutalityLevel: z.string().max(50).optional(),
  browserInfo: browserInfoSchema.optional(),
  pageUrl: z.string().max(2000).optional(),
});

async function handler(request: NextRequest) {
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ success: false, error: 'Invalid JSON' }, { status: 400 });
  }

  const parsed = errorLogSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ success: false, error: 'Invalid error report' }, { status: 400 });
  }
  const data = parsed.data;

  // Crawlers and link-preview fetchers fail in ways no user sees (no WebSocket,
  // no viewport, stale chunks). Accept the report so they do not retry, drop it.
  if (isCrawlerUserAgent(data.browserInfo?.userAgent ?? request.headers.get('user-agent'))) {
    return NextResponse.json({ success: true, skipped: 'crawler' });
  }

  try {
    const convex = (await getAuthedConvexClient().catch(() => null)) ?? getConvexClient();
    await convex.mutation(api.errorLogs.submit, {
      bridgeSecret: process.env.STRIPE_WEBHOOK_BRIDGE_SECRET,
      feature: data.feature,
      errorType: data.errorType,
      errorMessage: data.errorMessage,
      errorStack: data.errorStack,
      cvFileSize: data.cvFileSize,
      cvFileType: data.cvFileType,
      cvContentLength: data.cvContentLength,
      brutalityLevel: data.brutalityLevel,
      browserInfo: data.browserInfo ?? {
        userAgent: request.headers.get('user-agent') || 'unknown',
        platform: 'unknown',
        language: request.headers.get('accept-language')?.split(',')[0] || 'unknown',
        viewportWidth: 0,
        viewportHeight: 0,
      },
      pageUrl: withoutSensitiveParams(data.pageUrl ?? request.headers.get('referer') ?? 'unknown'),
      phase: data.phase,
    });

    return NextResponse.json({ success: true });
  } catch {
    return NextResponse.json({ success: false, error: 'Failed to log error' }, { status: 500 });
  }
}

export const POST = withRateLimit(handler);
