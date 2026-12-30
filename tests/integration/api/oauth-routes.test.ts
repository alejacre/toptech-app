import { describe, it, expect, beforeEach, vi } from 'vitest';
import { NextRequest } from 'next/server';
import { sha256Base64url } from '@/lib/oauth/crypto';

/**
 * Route-level coverage of the OAuth 2.1 authorization server: the Next.js
 * handlers do all crypto and parameter validation, Convex only stores hashes.
 * Convex is mocked at the `@/lib/oauth/server` boundary; the real
 * `withRateLimit` is swapped for a pass-through that records each route's budget.
 */
const mocks = vi.hoisted(() => ({
  callInternalQuery: vi.fn(),
  callInternalMutation: vi.fn(),
  authedMutation: vi.fn(),
  authed: true,
  routeLimits: new Map<unknown, { windowMs: number; maxRequests: number } | undefined>(),
  checkRateLimit: vi.fn(),
}));

vi.mock('@/lib/api/with-rate-limit', () => ({
  withRateLimit: (
    handler: (req: NextRequest) => Promise<Response>,
    config?: { windowMs: number; maxRequests: number },
  ) => {
    mocks.routeLimits.set(handler, config);
    return handler;
  },
  checkRateLimit: mocks.checkRateLimit,
}));
vi.mock('@/lib/oauth/server', () => ({
  callInternalQuery: mocks.callInternalQuery,
  callInternalMutation: mocks.callInternalMutation,
  publicOrigin: () => 'https://www.toptech.es',
  resourceIdentifier: () => 'https://www.toptech.es/api/mcp',
}));
vi.mock('@/lib/server/convex-auth-client', () => ({
  getAuthedConvexClient: async () => (mocks.authed ? { mutation: mocks.authedMutation } : null),
}));
vi.mock('../../../convex/_generated/api', () => ({
  internal: {
    oauth: {
      getClient: 'oauth:getClient',
      createAuthRequest: 'oauth:createAuthRequest',
      registerClient: 'oauth:registerClient',
      consumeAuthCode: 'oauth:consumeAuthCode',
      consumeRefreshToken: 'oauth:consumeRefreshToken',
      storeTokens: 'oauth:storeTokens',
      revokeToken: 'oauth:revokeToken',
    },
  },
  api: { oauth: { mintAuthCode: 'oauth:mintAuthCode', denyAuthRequest: 'oauth:denyAuthRequest' } },
}));

import { GET as authorize } from '@/app/api/oauth/authorize/route';
import { POST as decide } from '@/app/api/oauth/authorize/decision/route';
import { POST as register } from '@/app/api/oauth/register/route';
import { POST as revoke } from '@/app/api/oauth/revoke/route';
import { POST as token } from '@/app/api/oauth/token/route';
import { RATE_LIMITS } from '@/lib/constants/api';

const ORIGIN = 'https://www.toptech.es';
/** A real S256 challenge: 43 base64url characters. */
const CHALLENGE = 'E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM';
const CLIENT = {
  clientId: 'client_1',
  redirectUris: ['https://client.test/callback'],
  tokenEndpointAuthMethod: 'none' as string,
  clientSecretHash: undefined as string | undefined,
};

function json(url: string, body: unknown): NextRequest {
  return new NextRequest(url, {
    method: 'POST',
    body: JSON.stringify(body),
    headers: { 'Content-Type': 'application/json' },
  });
}
function form(url: string, fields: Record<string, string>): NextRequest {
  return new NextRequest(url, {
    method: 'POST',
    body: new URLSearchParams(fields).toString(),
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
  });
}

beforeEach(() => {
  mocks.callInternalQuery.mockReset();
  mocks.callInternalMutation.mockReset().mockResolvedValue(undefined);
  mocks.authedMutation.mockReset();
  mocks.checkRateLimit.mockReset().mockResolvedValue(null);
  mocks.authed = true;
  mocks.callInternalQuery.mockImplementation(async (_ref: unknown, args: { clientId: string }) =>
    args.clientId === CLIENT.clientId ? { ...CLIENT } : null,
  );
});

describe('GET /api/oauth/authorize', () => {
  const base = `${ORIGIN}/api/oauth/authorize`;
  const valid = {
    client_id: 'client_1',
    redirect_uri: 'https://client.test/callback',
    response_type: 'code',
    code_challenge: CHALLENGE,
    code_challenge_method: 'S256',
    state: 'xyz',
  };
  const url = (over: Record<string, string | null>) => {
    const u = new URL(base);
    for (const [k, v] of Object.entries({ ...valid, ...over })) if (v !== null) u.searchParams.set(k, v);
    return new NextRequest(u.toString());
  };

  it('shows inline errors for unknown client or unregistered redirect_uri (no open redirect)', async () => {
    expect((await authorize(url({ client_id: 'nope' }))).status).toBe(400);
    const res = await authorize(url({ redirect_uri: 'https://evil.test/cb' }));
    expect(res.status).toBe(400);
    expect(await res.text()).toMatch(/redirect_uri/);
    expect(mocks.callInternalMutation).not.toHaveBeenCalled();
  });

  it('redirects PKCE/response_type errors back to the registered redirect_uri with state', async () => {
    const res = await authorize(url({ code_challenge_method: 'plain' }));
    expect(res.status).toBe(307);
    const loc = new URL(res.headers.get('location')!);
    expect(loc.origin + loc.pathname).toBe('https://client.test/callback');
    expect(loc.searchParams.get('error')).toBe('invalid_request');
    expect(loc.searchParams.get('state')).toBe('xyz');
  });

  it('refuses a malformed PKCE challenge', async () => {
    for (const challenge of ['abc', `${CHALLENGE}!`, 'a'.repeat(129)]) {
      const res = await authorize(url({ code_challenge: challenge }));
      expect(new URL(res.headers.get('location')!).searchParams.get('error')).toBe('invalid_request');
    }
    expect(mocks.callInternalMutation).not.toHaveBeenCalled();
  });

  it('only issues codes for this MCP server as the resource', async () => {
    const res = await authorize(url({ resource: 'https://evil.example/api/mcp' }));
    expect(new URL(res.headers.get('location')!).searchParams.get('error')).toBe('invalid_target');
    expect(mocks.callInternalMutation).not.toHaveBeenCalled();

    for (const resource of ['https://www.toptech.es/api/mcp', 'https://toptech.es/api/mcp/']) {
      const ok = await authorize(url({ resource }));
      expect(new URL(ok.headers.get('location')!).pathname).toBe('/oauth/authorize');
    }
  });

  it('parks the validated request and sends the browser to the consent page', async () => {
    const res = await authorize(url({}));
    expect(res.status).toBe(307);
    const loc = new URL(res.headers.get('location')!);
    expect(loc.pathname).toBe('/oauth/authorize');
    const requestId = loc.searchParams.get('req');
    expect(requestId).toBeTruthy();
    expect(mocks.callInternalMutation).toHaveBeenCalledWith(
      'oauth:createAuthRequest',
      expect.objectContaining({ requestId, clientId: 'client_1', codeChallenge: CHALLENGE, state: 'xyz' }),
    );
  });
});

describe('POST /api/oauth/authorize/decision', () => {
  const url = `${ORIGIN}/api/oauth/authorize/decision`;

  it('refuses an approval posted from another site', async () => {
    const req = new NextRequest(`${ORIGIN}/api/oauth/authorize/decision`, {
      method: 'POST',
      body: JSON.stringify({ requestId: 'r1', approve: true }),
      headers: { 'Content-Type': 'application/json', Origin: 'https://evil.example' },
    });
    expect((await decide(req)).status).toBe(403);
    expect(mocks.authedMutation).not.toHaveBeenCalled();
  });

  it('requires a session and a requestId', async () => {
    expect((await decide(json(url, {}))).status).toBe(400);
    mocks.authed = false;
    expect((await decide(json(url, { requestId: 'r1', approve: true }))).status).toBe(401);
  });

  it('mints only the hash of the code and returns the client redirect with the plaintext code', async () => {
    mocks.authedMutation.mockResolvedValue({ redirectUri: 'https://client.test/callback', state: 's1' });
    const res = await decide(json(url, { requestId: 'r1', approve: true }));
    expect(res.status).toBe(200);
    const { redirect } = (await res.json()) as { redirect: string };
    const code = new URL(redirect).searchParams.get('code')!;
    expect(code).toHaveLength(43);
    const [, args] = mocks.authedMutation.mock.calls[0] as [unknown, { requestId: string; codeHash: string }];
    expect(args.codeHash).toBe(await sha256Base64url(code));
    expect(args).not.toHaveProperty('role');
    expect(new URL(redirect).searchParams.get('state')).toBe('s1');
  });

  it('on denial consumes the request and redirects to the client with error=access_denied (RFC 6749 §4.1.2.1)', async () => {
    mocks.authedMutation.mockResolvedValue({ redirectUri: 'https://client.test/callback?x=1', state: 's1' });
    const res = await decide(json(url, { requestId: 'r1', approve: false }));
    expect(res.status).toBe(200);
    const redirect = new URL(((await res.json()) as { redirect: string }).redirect);
    expect(redirect.origin + redirect.pathname).toBe('https://client.test/callback');
    expect(redirect.searchParams.get('x')).toBe('1');
    expect(redirect.searchParams.get('error')).toBe('access_denied');
    expect(redirect.searchParams.get('state')).toBe('s1');
    expect(redirect.searchParams.has('code')).toBe(false);
    expect(mocks.authedMutation).toHaveBeenCalledExactlyOnceWith('oauth:denyAuthRequest', { requestId: 'r1' });
  });

  it('reports a denial for an unknown or expired request without redirecting', async () => {
    mocks.authedMutation.mockRejectedValue(new Error('Unknown authorization request'));
    const res = await decide(json(url, { requestId: 'r1', approve: false }));
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: 'Unknown authorization request' });
  });
});

describe('POST /api/oauth/register', () => {
  const url = `${ORIGIN}/api/oauth/register`;

  it('rejects registrations without redirect_uris', async () => {
    const res = await register(json(url, { client_name: 'Claude' }));
    expect(res.status).toBe(400);
    expect(mocks.callInternalMutation).not.toHaveBeenCalled();
  });

  it.each([
    ['plain http on a public host', ['http://evil.example/cb']],
    ['a custom scheme', ['cursor://anysphere.cursor-mcp/oauth/callback']],
    ['javascript:', ['javascript:alert(1)']],
    ['userinfo that disguises the host', ['https://claude.ai@evil.example/cb']],
    ['a fragment', ['https://client.test/cb#x']],
    ['http on a look-alike loopback name', ['http://localhost.evil.example/cb']],
    ['a non-string entry', ['https://client.test/cb', 42]],
    ['more than 10 redirect URIs', Array.from({ length: 11 }, (_, i) => `https://client.test/cb${i}`)],
  ])('rejects %s without registering', async (_label, redirectUris) => {
    const res = await register(json(url, { client_name: 'Claude', redirect_uris: redirectUris }));
    expect(res.status).toBe(400);
    expect(await res.json()).toMatchObject({ error: 'invalid_redirect_uri' });
    expect(mocks.callInternalMutation).not.toHaveBeenCalled();
  });

  it('accepts the redirect URIs real connectors register (https hosts and loopback ports)', async () => {
    const res = await register(
      json(url, {
        client_name: '  Claude\u202e  ',
        redirect_uris: [
          'https://claude.ai/api/mcp/auth_callback',
          'http://127.0.0.1:33418/callback',
          'http://localhost:6274/oauth/callback',
          'http://[::1]:8080/callback',
        ],
      }),
    );
    expect(res.status).toBe(201);
    const stored = mocks.callInternalMutation.mock.calls.at(-1)![1] as { clientName: string };
    expect(stored.clientName).toBe('Claude');
  });

  it('registers a public client and never stores a plaintext secret for confidential ones', async () => {
    const pub = await register(json(url, { redirect_uris: ['https://client.test/cb'] }));
    expect(pub.status).toBe(201);
    expect(await pub.json()).toMatchObject({ token_endpoint_auth_method: 'none' });

    const conf = await register(
      json(url, { redirect_uris: ['https://client.test/cb'], token_endpoint_auth_method: 'client_secret_post' }),
    );
    const body = (await conf.json()) as { client_secret: string };
    expect(body.client_secret).toBeTruthy();
    const stored = mocks.callInternalMutation.mock.calls.at(-1)![1] as { clientSecretHash: string };
    expect(stored.clientSecretHash).toBe(await sha256Base64url(body.client_secret));
    expect(JSON.stringify(stored)).not.toContain(body.client_secret);
  });
});

describe('POST /api/oauth/token', () => {
  const url = `${ORIGIN}/api/oauth/token`;
  const verifier = 'dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk';

  it('rejects unknown clients and wrong client secrets in constant-time compare', async () => {
    expect((await token(form(url, { grant_type: 'authorization_code', client_id: 'nope' }))).status).toBe(401);
    mocks.callInternalQuery.mockResolvedValue({
      ...CLIENT,
      tokenEndpointAuthMethod: 'client_secret_post',
      clientSecretHash: await sha256Base64url('right'),
    });
    expect(
      (await token(form(url, { grant_type: 'authorization_code', client_id: 'client_1', client_secret: 'wrong' })))
        .status,
    ).toBe(401);
  });

  it('exchanges a code only when client, redirect_uri and PKCE all match', async () => {
    const challenge = await sha256Base64url(verifier);
    const grant = {
      clientId: 'client_1',
      redirectUri: 'https://client.test/callback',
      codeChallenge: challenge,
      userId: 'user_1',
      role: 'user',
      scope: 'user',
    };
    const accessExpiresAt = Date.now() + 3600_000;
    mocks.callInternalMutation.mockImplementation(async (ref: unknown) =>
      ref === 'oauth:consumeAuthCode'
        ? grant
        : ref === 'oauth:storeTokens'
          ? { accessExpiresAt, refreshExpiresAt: accessExpiresAt }
          : undefined,
    );

    const bad = await token(
      form(url, {
        grant_type: 'authorization_code',
        client_id: 'client_1',
        code: 'c',
        code_verifier: 'not-the-verifier',
        redirect_uri: grant.redirectUri,
      }),
    );
    expect(bad.status).toBe(400);
    expect(await bad.json()).toMatchObject({ error: 'invalid_grant' });

    const ok = await token(
      form(url, {
        grant_type: 'authorization_code',
        client_id: 'client_1',
        code: 'c',
        code_verifier: verifier,
        redirect_uri: grant.redirectUri,
      }),
    );
    expect(ok.status).toBe(200);
    expect(ok.headers.get('cache-control')).toBe('no-store');
    const body = (await ok.json()) as {
      access_token: string;
      refresh_token: string;
      token_type: string;
      expires_in: number;
      scope: string;
    };
    expect(body.token_type).toBe('Bearer');
    // expires_in comes from the expiry Convex stored, not a second copy of the TTL.
    expect(body.expires_in).toBeGreaterThan(3590);
    expect(body.expires_in).toBeLessThanOrEqual(3600);
    expect(body.scope).toBe('user');
    const stored = mocks.callInternalMutation.mock.calls.find((c) => c[0] === 'oauth:storeTokens')![1] as {
      accessTokenHash: string;
      refreshTokenHash: string;
    };
    expect(stored.accessTokenHash).toBe(await sha256Base64url(body.access_token));
    expect(stored.refreshTokenHash).toBe(await sha256Base64url(body.refresh_token));
  });

  it('asks Convex to rotate the refresh token for the authenticated client only', async () => {
    mocks.callInternalMutation.mockImplementation(async (ref: unknown) =>
      ref === 'oauth:consumeRefreshToken' ? null : undefined,
    );
    const res = await token(form(url, { grant_type: 'refresh_token', client_id: 'client_1', refresh_token: 'rt' }));
    expect(res.status).toBe(400);
    expect(await res.json()).toMatchObject({ error: 'invalid_grant' });
    expect(mocks.callInternalMutation).toHaveBeenCalledWith('oauth:consumeRefreshToken', {
      refreshTokenHash: await sha256Base64url('rt'),
      clientId: 'client_1',
    });
  });

  it('refuses a token request for another resource', async () => {
    const challenge = await sha256Base64url(verifier);
    mocks.callInternalMutation.mockImplementation(async (ref: unknown) =>
      ref === 'oauth:consumeAuthCode'
        ? {
            clientId: 'client_1',
            redirectUri: 'https://client.test/callback',
            codeChallenge: challenge,
            userId: 'user_1',
            role: 'user',
            scope: 'user',
            resource: 'https://www.toptech.es/api/mcp',
          }
        : undefined,
    );
    const res = await token(
      form(url, {
        grant_type: 'authorization_code',
        client_id: 'client_1',
        code: 'c',
        code_verifier: verifier,
        redirect_uri: 'https://client.test/callback',
        resource: 'https://evil.example/api/mcp',
      }),
    );
    expect(res.status).toBe(400);
    expect(await res.json()).toMatchObject({ error: 'invalid_target' });
    expect(mocks.callInternalMutation.mock.calls.some((c) => c[0] === 'oauth:storeTokens')).toBe(false);
  });

  it('rejects unsupported grant types', async () => {
    const res = await token(form(url, { grant_type: 'password', client_id: 'client_1' }));
    expect(await res.json()).toMatchObject({ error: 'unsupported_grant_type' });
  });
});

describe('OAuth rate-limit budgets', () => {
  it('gives connector endpoints their own per-IP budgets above the default (shared vendor egress IPs)', () => {
    for (const route of [token, register, revoke]) {
      const limit = mocks.routeLimits.get(route);
      expect(limit).toBeDefined();
      expect(limit!.maxRequests).toBeGreaterThan(RATE_LIMITS.default.maxRequests);
    }
  });

  function refreshFrom(ip: string): NextRequest {
    const req = form(`${ORIGIN}/api/oauth/token`, {
      grant_type: 'refresh_token',
      client_id: 'client_1',
      refresh_token: 'rt',
    });
    req.headers.set('x-forwarded-for', ip);
    return req;
  }

  it('budgets the token endpoint per client_id and IP, and stops before minting when it is spent', async () => {
    mocks.callInternalQuery.mockResolvedValue(CLIENT);
    mocks.checkRateLimit.mockResolvedValue(new Response(null, { status: 429 }));
    const res = await token(refreshFrom('203.0.113.7'));
    expect(res.status).toBe(429);
    expect(mocks.checkRateLimit).toHaveBeenCalledWith(
      'oauth-client:client_1:203.0.113.7',
      '/api/oauth/token',
      RATE_LIMITS.oauthTokenPerClient,
    );
    expect(mocks.callInternalMutation).not.toHaveBeenCalled();
  });

  it('a public client_id drained from another IP does not lock out the real connector', async () => {
    mocks.callInternalQuery.mockResolvedValue(CLIENT);
    const spent = new Set<string>();
    mocks.checkRateLimit.mockImplementation(async (key: string) =>
      spent.has(key) ? new Response(null, { status: 429 }) : null,
    );
    spent.add('oauth-client:client_1:198.51.100.9'); // attacker spent its own bucket
    mocks.callInternalMutation.mockImplementation(async (ref: unknown) =>
      ref === 'oauth:consumeRefreshToken'
        ? { userId: 'user_1', role: 'user', scope: 'user' }
        : ref === 'oauth:storeTokens'
          ? { accessExpiresAt: Date.now() + 3600_000, refreshExpiresAt: Date.now() }
          : undefined,
    );

    expect((await token(refreshFrom('198.51.100.9'))).status).toBe(429);
    expect((await token(refreshFrom('203.0.113.7'))).status).toBe(200);
  });

  it('does not open a client bucket for unknown client_ids', async () => {
    mocks.callInternalQuery.mockResolvedValue(null);
    await token(form(`${ORIGIN}/api/oauth/token`, { grant_type: 'refresh_token', client_id: 'nope' }));
    expect(mocks.checkRateLimit).not.toHaveBeenCalled();
  });
});

describe('POST /api/oauth/revoke', () => {
  const url = `${ORIGIN}/api/oauth/revoke`;

  it('revokes by hash and always answers 200 (no token-existence leak)', async () => {
    expect((await revoke(form(url, { token: 'abc' }))).status).toBe(200);
    expect(mocks.callInternalMutation).toHaveBeenCalledWith('oauth:revokeToken', {
      tokenHash: await sha256Base64url('abc'),
    });
    mocks.callInternalMutation.mockClear();
    expect((await revoke(form(url, {}))).status).toBe(200);
    expect(mocks.callInternalMutation).not.toHaveBeenCalled();
  });
});
