import { NextRequest } from 'next/server';
import { withRateLimit } from '@/lib/api/with-rate-limit';
import { RATE_LIMITS } from '@/lib/constants/api';
import { callInternalMutation } from '@/lib/oauth/server';
import { randomId, randomToken, sha256Base64url } from '@/lib/oauth/crypto';
import { OAUTH_CORS, oauthError, oauthPreflight, readJsonObject } from '@/lib/oauth/http';
import { internal } from '../../../../../convex/_generated/api';
import { sanitizeClientName, validateRedirectUris } from '../../../../../convex/lib/oauthRedirect';

export const runtime = 'nodejs';

// RFC 7591 Dynamic Client Registration. Public + unauthenticated by protocol, so
// it is rate-limited and strictly validates redirect_uris: https on a public host,
// or http loopback for native clients, at most 10 (convex/lib/oauthRedirect.ts).
// Claude registers here on first connect and gets back a client_id (+ secret only
// if it asked to be confidential). A registration that never exchanges a code is
// deleted after 7 days.
async function handler(req: NextRequest): Promise<Response> {
  const body = await readJsonObject(req);
  if (!body) return oauthError('invalid_client_metadata', 'Body must be JSON');

  const rawRedirectUris: unknown[] = Array.isArray(body.redirect_uris) ? body.redirect_uris : [];
  const redirectUris = rawRedirectUris.filter((u): u is string => typeof u === 'string');
  const redirectProblem =
    redirectUris.length !== rawRedirectUris.length
      ? 'redirect_uris must be strings'
      : validateRedirectUris(redirectUris);
  if (redirectProblem) return oauthError('invalid_redirect_uri', redirectProblem);

  const authMethod = body.token_endpoint_auth_method === 'client_secret_post' ? 'client_secret_post' : 'none';
  const clientId = randomId();
  let clientSecret: string | undefined;
  let clientSecretHash: string | undefined;
  if (authMethod === 'client_secret_post') {
    clientSecret = randomToken(32);
    clientSecretHash = await sha256Base64url(clientSecret);
  }

  try {
    await callInternalMutation(internal.oauth.registerClient, {
      clientId,
      clientSecretHash,
      redirectUris,
      clientName: sanitizeClientName(body.client_name),
      tokenEndpointAuthMethod: authMethod,
    });
  } catch (err) {
    return oauthError('invalid_client_metadata', err instanceof Error ? err.message : 'registration failed');
  }

  // RFC 7591 success response (201).
  return Response.json(
    {
      client_id: clientId,
      ...(clientSecret ? { client_secret: clientSecret } : {}),
      redirect_uris: redirectUris,
      token_endpoint_auth_method: authMethod,
      grant_types: ['authorization_code', 'refresh_token'],
      response_types: ['code'],
    },
    { status: 201, headers: OAUTH_CORS },
  );
}

export const POST = withRateLimit(handler, RATE_LIMITS.oauthRegister);

export const OPTIONS = oauthPreflight;
