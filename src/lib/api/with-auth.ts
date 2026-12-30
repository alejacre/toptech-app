import { NextRequest, NextResponse } from 'next/server';
import type { ConvexHttpClient } from 'convex/browser';
import { getAuthedConvexClient, getBearerConvexClient } from '@/lib/server/convex-auth-client';
import { isConvexAuthRejection, readBearerCredential } from '@/lib/server/bearer-auth';
import { isCrossOriginRequest } from '@/lib/api/same-origin';
import { api } from '../../../convex/_generated/api';
import type { Id } from '../../../convex/_generated/dataModel';
import type { UserEntitlements } from '@/lib/types';

export interface AuthContext {
  email: string;
  userId: Id<'users'>;
  convex: ConvexHttpClient;
  entitlements?: UserEntitlements | null;
}

function unauthorized(bearer: boolean): NextResponse {
  return NextResponse.json(
    { success: false, error: 'No autorizado' },
    { status: 401, ...(bearer && { headers: { 'WWW-Authenticate': 'Bearer error="invalid_token"' } }) },
  );
}

/**
 * Resolves the caller from the web session cookie or, when the request has an
 * `Authorization` header, only from that Bearer token (the native app). Either
 * way Convex verifies the token and `users.currentUser` names the user, so a
 * Bearer request gets the same per-user checks as the web. A Bearer header
 * that Convex refuses is a 401; it never falls back to the cookie.
 */
export function withAuth(
  handler: (request: NextRequest, auth: AuthContext) => Promise<Response>,
): (request: NextRequest) => Promise<Response> {
  return async function authenticatedHandler(request: NextRequest): Promise<Response> {
    if (isCrossOriginRequest(request)) {
      return NextResponse.json({ success: false, error: 'Origen no permitido' }, { status: 403 });
    }
    const bearer = readBearerCredential(request);
    if (bearer.kind === 'malformed') return unauthorized(true);
    const usesBearer = bearer.kind === 'token';
    try {
      const convex = usesBearer ? getBearerConvexClient(bearer.token) : await getAuthedConvexClient();
      if (!convex) return unauthorized(false);

      const user = await convex.query(api.users.currentUser, {}).catch((error: unknown) => {
        if (usesBearer && isConvexAuthRejection(error)) return 'rejected' as const;
        throw error;
      });
      if (user === 'rejected' || !user?.email) return unauthorized(usesBearer);

      return await handler(request, { email: user.email, userId: user._id, convex });
    } catch (error) {
      console.error('Auth middleware error:', error);
      return NextResponse.json({ success: false, error: 'Error del servidor. Intenta de nuevo.' }, { status: 500 });
    }
  };
}

/**
 * The signed-in caller's id on a public route, resolved like withAuth (cookie,
 * or only the Bearer token when one is sent), or null for an anonymous caller.
 * Any auth failure, and a cross-origin request, reads as anonymous: the route
 * stays open and only loses the per-user accounting.
 */
export async function optionalUserId(request: NextRequest): Promise<Id<'users'> | null> {
  if (isCrossOriginRequest(request)) return null;
  const bearer = readBearerCredential(request);
  if (bearer.kind === 'malformed') return null;
  try {
    const convex = bearer.kind === 'token' ? getBearerConvexClient(bearer.token) : await getAuthedConvexClient();
    const user = convex ? await convex.query(api.users.currentUser, {}) : null;
    return user?._id ?? null;
  } catch {
    return null;
  }
}
