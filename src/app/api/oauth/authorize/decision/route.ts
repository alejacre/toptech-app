import { NextRequest } from 'next/server';
import { getAuthedConvexClient } from '@/lib/server/convex-auth-client';
import { isCrossOriginRequest } from '@/lib/api/same-origin';
import { randomToken, sha256Base64url } from '@/lib/oauth/crypto';
import { api } from '../../../../../../convex/_generated/api';

export const runtime = 'nodejs';

/**
 * Consent decision. Runs in the browser user's Convex Auth session (read from
 * cookies by getAuthedConvexClient). On approve, generates the plaintext code
 * here, stores only its hash via mintAuthCode  -  which derives the role from the
 * authenticated user server-side  -  and returns the redirect URL (code + state)
 * for the browser to follow back to the OAuth client. The role is never taken
 * from the client. On deny, consumes the request and returns the client
 * redirect with `error=access_denied` (+ state), RFC 6749 §4.1.2.1.
 */
export async function POST(req: NextRequest): Promise<Response> {
  // Only the consent page on this origin may approve a grant.
  if (isCrossOriginRequest(req)) return Response.json({ error: 'Cross-origin request refused' }, { status: 403 });
  let body: { requestId?: string; approve?: boolean };
  try {
    body = await req.json();
  } catch {
    return Response.json({ error: 'Body must be JSON' }, { status: 400 });
  }
  const { requestId, approve } = body;
  if (!requestId) return Response.json({ error: 'requestId is required' }, { status: 400 });

  const convex = await getAuthedConvexClient();
  if (!convex) return Response.json({ error: 'Not authenticated' }, { status: 401 });

  if (!approve) {
    try {
      const { redirectUri, state } = await convex.mutation(api.oauth.denyAuthRequest, { requestId });
      const u = new URL(redirectUri);
      u.searchParams.set('error', 'access_denied');
      if (state) u.searchParams.set('state', state);
      return Response.json({ redirect: u.toString() });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Authorization failed';
      return Response.json({ error: message }, { status: 400 });
    }
  }

  const code = randomToken(32);
  const codeHash = await sha256Base64url(code);

  try {
    const { redirectUri, state } = await convex.mutation(api.oauth.mintAuthCode, { requestId, codeHash });
    const u = new URL(redirectUri);
    u.searchParams.set('code', code);
    if (state) u.searchParams.set('state', state);
    return Response.json({ redirect: u.toString() });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Authorization failed';
    return Response.json({ error: message }, { status: 400 });
  }
}
