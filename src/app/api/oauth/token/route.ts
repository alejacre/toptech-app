import { secretMatches } from '@/lib/server/secret-compare';
import { NextRequest } from 'next/server';
import { checkRateLimit, withRateLimit } from '@/lib/api/with-rate-limit';
import { RATE_LIMITS } from '@/lib/constants/api';
import { getClientIp } from '@/lib/server/client-ip';
import { callInternalMutation, callInternalQuery } from '@/lib/oauth/server';
import { randomToken, sha256Base64url, verifyPkceS256 } from '@/lib/oauth/crypto';
import { isOwnResource } from '@/lib/oauth/resource';
import { oauthError, oauthPreflight, OAUTH_CORS, readOAuthForm } from '@/lib/oauth/http';
import { USER_SCOPE } from '@/lib/mcp/scopes';
import { internal } from '../../../../../convex/_generated/api';

export const runtime = 'nodejs';

async function issueTokens(params: {
  clientId: string;
  userId: string;
  scope?: string;
  rotatedFrom?: string;
}): Promise<Response> {
  const accessToken = randomToken(32);
  const refreshToken = randomToken(32);
  const [accessTokenHash, refreshTokenHash] = await Promise.all([
    sha256Base64url(accessToken),
    sha256Base64url(refreshToken),
  ]);
  // `role` stays in storeTokens' args for the stored shape; OAuth grants are always `user`.
  const { accessExpiresAt } = await callInternalMutation(internal.oauth.storeTokens, {
    accessTokenHash,
    refreshTokenHash,
    clientId: params.clientId,
    userId: params.userId as never,
    role: USER_SCOPE,
    scope: params.scope,
    rotatedFrom: params.rotatedFrom,
  });
  return Response.json(
    {
      access_token: accessToken,
      refresh_token: refreshToken,
      token_type: 'Bearer',
      expires_in: Math.max(0, Math.round((accessExpiresAt - Date.now()) / 1000)),
      scope: params.scope ?? USER_SCOPE,
    },
    { headers: { ...OAUTH_CORS, 'Cache-Control': 'no-store' } },
  );
}

async function verifyClient(clientId: string, body: Record<string, string>): Promise<boolean> {
  const client = await callInternalQuery(internal.oauth.getClient, { clientId });
  if (!client) return false;
  if (client.tokenEndpointAuthMethod === 'client_secret_post') {
    const secret = body.client_secret;
    if (!secret || !client.clientSecretHash) return false;
    return secretMatches(await sha256Base64url(secret), client.clientSecretHash);
  }
  return true; // public client
}

async function handler(req: NextRequest): Promise<Response> {
  const body = await readOAuthForm(req);
  if (!body) return oauthError('invalid_request', 'Unparseable body');

  const grantType = body.grant_type;
  const clientId = body.client_id;
  if (!clientId) return oauthError('invalid_client', 'client_id is required');
  if (!(await verifyClient(clientId, body))) return oauthError('invalid_client', 'client authentication failed', 401);
  // Per-connection budget under the per-IP ceiling: vendors share egress IPs, so
  // that ceiling alone would let one busy vendor throttle every user. Keyed by
  // client_id + IP because a public client's id is not a secret: a client_id-only
  // bucket could be drained from anywhere, locking out the real connector.
  // Checked after verification so unknown client_ids never create buckets.
  const limited = await checkRateLimit(
    `oauth-client:${clientId}:${getClientIp(req)}`,
    '/api/oauth/token',
    RATE_LIMITS.oauthTokenPerClient,
  );
  if (limited) return limited;
  // Tokens are only ever for our MCP server (RFC 8707 audience).
  if (body.resource !== undefined && !isOwnResource(body.resource)) {
    return oauthError('invalid_target', 'resource must be this MCP server');
  }

  if (grantType === 'authorization_code') {
    const code = body.code;
    const verifier = body.code_verifier;
    const redirectUri = body.redirect_uri;
    if (!code || !verifier || !redirectUri) {
      return oauthError('invalid_request', 'code, code_verifier and redirect_uri are required');
    }
    const codeHash = await sha256Base64url(code);
    const grant = await callInternalMutation(internal.oauth.consumeAuthCode, { codeHash });
    if (!grant) return oauthError('invalid_grant', 'authorization code is invalid, used, or expired');
    if (grant.clientId !== clientId) return oauthError('invalid_grant', 'code was issued to a different client');
    if (grant.redirectUri !== redirectUri) return oauthError('invalid_grant', 'redirect_uri mismatch');
    if (grant.resource !== undefined && !isOwnResource(grant.resource)) {
      return oauthError('invalid_target', 'code was issued for another resource');
    }
    if (!(await verifyPkceS256(verifier, grant.codeChallenge))) {
      return oauthError('invalid_grant', 'PKCE verification failed');
    }
    return issueTokens({ clientId, userId: grant.userId, scope: grant.scope });
  }

  if (grantType === 'refresh_token') {
    const refreshToken = body.refresh_token;
    if (!refreshToken) return oauthError('invalid_request', 'refresh_token is required');
    const refreshTokenHash = await sha256Base64url(refreshToken);
    // Convex checks the client before consuming, and revokes the grant on reuse.
    const grant = await callInternalMutation(internal.oauth.consumeRefreshToken, { refreshTokenHash, clientId });
    if (!grant) return oauthError('invalid_grant', 'refresh token is invalid, revoked, or expired');
    return issueTokens({
      clientId,
      userId: grant.userId,
      scope: grant.scope,
      rotatedFrom: refreshTokenHash,
    });
  }

  return oauthError('unsupported_grant_type', `grant_type '${grantType}' is not supported`);
}

export const POST = withRateLimit(handler, RATE_LIMITS.oauthTokenPerIp);

export const OPTIONS = oauthPreflight;
