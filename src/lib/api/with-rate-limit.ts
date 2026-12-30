import { NextRequest, NextResponse } from 'next/server';
import { getConvexClient } from '@/lib/convex-client';
import { api } from '../../../convex/_generated/api';
import { RATE_LIMITS } from '@/lib/constants/api';
import { getClientIp } from '@/lib/server/client-ip';
import type { SubStepRoute } from './sub-step-ai-jobs';

type RateLimitErrorResponse = { success: false; error: string };

export interface RateLimitConfig {
  windowMs: number;
  maxRequests: number;
}

const DEFAULT_RATE_LIMIT_CONFIG: RateLimitConfig = RATE_LIMITS.default;

/**
 * Consume one request from the `key` bucket for `endpoint`. Returns the 429/503
 * response to send when the request must stop, otherwise null. Fails closed.
 * Use it directly when the bucket key is not the client IP (e.g. an OAuth
 * client_id read from the body).
 */
export async function checkRateLimit(key: string, endpoint: string, config: RateLimitConfig): Promise<Response | null> {
  try {
    const convex = getConvexClient();
    const rateLimitResult = await convex.mutation(api.ipRateLimit.checkAndIncrement, {
      // General Next→Convex server-bridge secret (see convex/lib/bridgeAuth.ts)
      bridgeSecret: process.env.STRIPE_WEBHOOK_BRIDGE_SECRET,
      ip: key,
      endpoint,
      windowMs: config.windowMs,
      maxRequests: config.maxRequests,
    });

    if (!rateLimitResult.allowed) {
      return NextResponse.json<RateLimitErrorResponse>(
        { success: false, error: 'Demasiadas solicitudes. Intenta de nuevo más tarde.' },
        { status: 429 },
      );
    }
  } catch (error) {
    console.error('Rate limit check failed:', error);
    return NextResponse.json<RateLimitErrorResponse>(
      { success: false, error: 'Servicio no disponible. Intenta de nuevo.' },
      { status: 503 },
    );
  }
  return null;
}

export function withRateLimit(
  handler: (request: NextRequest) => Promise<Response>,
  config: RateLimitConfig = DEFAULT_RATE_LIMIT_CONFIG,
): (request: NextRequest) => Promise<Response> {
  return async function (request: NextRequest) {
    const limited = await checkRateLimit(getClientIp(request), new URL(request.url).pathname, config);
    return limited ?? handler(request);
  };
}

/**
 * One hourly bucket per signed-in user and route, shared by the web route
 * (withUserRateLimit) and the user MCP tool that does the same work, so the two
 * surfaces together get the route's budget once. MCP vendors call from shared
 * egress IPs, so the MCP side has only this one; the web keeps its per-IP check too.
 */
export function checkUserRouteBudget(
  userId: string,
  route: string,
  config: RateLimitConfig = DEFAULT_RATE_LIMIT_CONFIG,
): Promise<Response | null> {
  return checkRateLimit(`user:${userId}`, route, config);
}

/**
 * Inside withAuth: counts the request in the caller's per-user bucket for
 * `route` (the request path by default). The sub-step routes name theirs from
 * `SUB_STEP_ROUTES`: that bucket is the one the user MCP tool doing the same work spends.
 */
export function withUserRateLimit<Auth extends { userId: string }>(
  handler: (request: NextRequest, auth: Auth) => Promise<Response>,
  config: RateLimitConfig = DEFAULT_RATE_LIMIT_CONFIG,
  route?: SubStepRoute,
): (request: NextRequest, auth: Auth) => Promise<Response> {
  return async function (request: NextRequest, auth: Auth) {
    const limited = await checkUserRouteBudget(auth.userId, route ?? new URL(request.url).pathname, config);
    return limited ?? handler(request, auth);
  };
}
