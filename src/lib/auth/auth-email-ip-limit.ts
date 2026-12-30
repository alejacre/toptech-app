import type { NextRequest } from 'next/server';
import { getConvexClient } from '@/lib/convex-client';
import { getClientIp } from '@/lib/server/client-ip';
import { api } from '../../../convex/_generated/api';
import { AUTH_ERROR_CODES } from '../../../convex/lib/authErrors';

/**
 * Per-IP budget for the password flows that email a code (sign-up and reset),
 * applied in the Next.js auth proxy before the request reaches Convex. Generous on purpose: a classroom behind one NAT signs up together,
 * resends included.
 * The tight limit is per inbox, in Convex (`authEmailThrottle`), and also
 * covers callers that skip this proxy.
 */
const AUTH_EMAIL_IP_LIMIT = { windowMs: 60 * 60 * 1000, maxRequests: 60 } as const;
/**
 * For an auth request that emails a code (`classifyAuthRequest(...).sendsEmail`):
 * a 429 response when this IP is over its auth email budget, otherwise null.
 */
export async function limitAuthEmailByIp(request: NextRequest): Promise<Response | null> {
  try {
    const result = await getConvexClient().mutation(api.ipRateLimit.checkAndIncrement, {
      bridgeSecret: process.env.STRIPE_WEBHOOK_BRIDGE_SECRET,
      ip: getClientIp(request),
      endpoint: '/api/auth:email',
      ...AUTH_EMAIL_IP_LIMIT,
    });
    if (!result.allowed) return Response.json({ error: AUTH_ERROR_CODES.authEmailRateLimited }, { status: 429 });
  } catch (error) {
    // Fail open: the per-inbox budget in Convex still caps every send.
    console.error('[auth] IP limit check failed', error instanceof Error ? error.message : error);
  }
  return null;
}
