import { NextRequest, NextResponse } from 'next/server';
import { withRateLimit } from '@/lib/api/with-rate-limit';
import { callInternalMutation, callInternalQuery, publicOrigin } from '@/lib/oauth/server';
import { randomId } from '@/lib/oauth/crypto';
import { isOwnResource, isValidCodeChallenge } from '@/lib/oauth/resource';
import { internal } from '../../../../../convex/_generated/api';

export const runtime = 'nodejs';

/**
 * OAuth 2.1 authorization endpoint (machine entry point). Validates every
 * client-supplied parameter against the registered client, parks the validated
 * request, and 302-redirects the browser to the consent PAGE carrying only an
 * opaque request id. Errors that cannot be safely redirected (bad client_id /
 * redirect_uri) are shown inline; all others redirect back to the client with an
 * OAuth error per RFC 6749 §4.1.2.1.
 */
async function authorize(req: NextRequest): Promise<Response> {
  const p = req.nextUrl.searchParams;
  const clientId = p.get('client_id');
  const redirectUri = p.get('redirect_uri');
  const responseType = p.get('response_type');
  const codeChallenge = p.get('code_challenge');
  const codeChallengeMethod = p.get('code_challenge_method');
  const scope = p.get('scope') ?? undefined;
  const state = p.get('state') ?? undefined;
  const resource = p.get('resource') ?? undefined;

  const bad = (msg: string) =>
    new Response(`Invalid authorization request: ${msg}`, { status: 400, headers: { 'Content-Type': 'text/plain' } });

  if (!clientId) return bad('missing client_id');
  if (!redirectUri) return bad('missing redirect_uri');

  const client = await callInternalQuery(internal.oauth.getClient, { clientId });
  if (!client) return bad('unknown client_id');
  // Exact redirect_uri match prevents open-redirect / token exfiltration.
  if (!client.redirectUris.includes(redirectUri)) return bad('redirect_uri not registered for this client');

  // From here, errors are safe to redirect back to the (validated) redirect_uri.
  const errorRedirect = (error: string, description: string) => {
    const u = new URL(redirectUri);
    u.searchParams.set('error', error);
    u.searchParams.set('error_description', description);
    if (state) u.searchParams.set('state', state);
    return NextResponse.redirect(u.toString());
  };

  if (responseType !== 'code')
    return errorRedirect('unsupported_response_type', 'only response_type=code is supported');
  if (!codeChallenge) return errorRedirect('invalid_request', 'code_challenge is required (PKCE)');
  if (codeChallengeMethod !== 'S256') return errorRedirect('invalid_request', 'code_challenge_method must be S256');
  if (!isValidCodeChallenge(codeChallenge)) return errorRedirect('invalid_request', 'malformed code_challenge');
  if (resource !== undefined && !isOwnResource(resource)) {
    return errorRedirect('invalid_target', 'resource must be this MCP server');
  }

  const requestId = randomId();
  await callInternalMutation(internal.oauth.createAuthRequest, {
    requestId,
    clientId,
    redirectUri,
    codeChallenge,
    codeChallengeMethod,
    scope,
    state,
    resource,
  });

  // Redirect the BROWSER to the consent page (a real page, so the login round-trip
  // via next/navigation works). Locale-default (es) has no prefix.
  const consent = new URL(`${publicOrigin()}/oauth/authorize`);
  consent.searchParams.set('req', requestId);
  return NextResponse.redirect(consent.toString());
}

// Every valid request inserts an oauthAuthRequests row, so cap it per IP.
export const GET = withRateLimit(authorize);
