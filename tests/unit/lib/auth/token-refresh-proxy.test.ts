// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';
import { NextRequest, NextResponse } from 'next/server';
import { settleFailedTokenRefresh } from '@/lib/auth/token-refresh-proxy';

const ORIGIN = 'https://www.toptech.es';
const REFRESH = { action: 'auth:signIn', args: { refreshToken: 'dummy' } };
const FAST = { retryDelayMs: 0, attemptTimeoutMs: 50 };

function post(body: unknown, path = '/api/auth'): NextRequest {
  return new NextRequest(`${ORIGIN}${path}`, {
    method: 'POST',
    headers: { Host: 'www.toptech.es', Origin: ORIGIN, 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
}

const rejected = (error: string) => NextResponse.json({ error }, { status: 400 });
const refreshed = () => NextResponse.json({ tokens: { token: 'jwt', refreshToken: 'dummy' } });

async function expectSignedOut(response: Response | null) {
  expect(response?.status).toBe(200);
  expect(await response?.json()).toEqual({ tokens: null });
  const cookies = response?.headers.get('set-cookie') ?? '';
  expect(cookies).toContain('__Host-__convexAuthJWT=;');
  expect(cookies).toContain('__Host-__convexAuthRefreshToken=;');
}

describe('token refresh proxy', () => {
  // The Convex client never settles when the refresh call throws, so the app would wait forever.
  it('answers an unreadable refresh token as "signed out" at once, without retrying', async () => {
    const forward = vi.fn(async () => rejected("Uncaught Error: Can't parse refresh token: xxxxx"));
    await expectSignedOut(await settleFailedTokenRefresh(post(REFRESH), forward, FAST));
    expect(forward).toHaveBeenCalledTimes(1);
  });

  it('retries a backend error once and passes the retry through when it works', async () => {
    const forward = vi.fn<(request: NextRequest) => Promise<Response>>();
    forward.mockResolvedValueOnce(rejected('[Request ID: 1] Server Error')).mockResolvedValueOnce(refreshed());

    const response = await settleFailedTokenRefresh(post(REFRESH), forward, FAST);

    expect(forward).toHaveBeenCalledTimes(2);
    expect(await response?.json()).toEqual({ tokens: { token: 'jwt', refreshToken: 'dummy' } });
    // Each attempt gets the body: Convex Auth reads it from the request it is given.
    for (const [request] of forward.mock.calls) expect(await request.json()).toEqual(REFRESH);
  });

  it('signs out after the one retry also fails, a thrown error or a timeout', async () => {
    const forward = vi
      .fn<(request: NextRequest) => Promise<Response>>()
      .mockRejectedValueOnce(new Error('fetch failed'))
      .mockImplementationOnce(() => new Promise(() => {}));

    await expectSignedOut(await settleFailedTokenRefresh(post(REFRESH), forward, FAST));
    expect(forward).toHaveBeenCalledTimes(2);
  });

  it('passes a successful refresh through untouched', async () => {
    const ok = refreshed();
    const forward = vi.fn(async () => ok);
    expect(await settleFailedTokenRefresh(post(REFRESH), forward, FAST)).toBe(ok);
    expect(forward).toHaveBeenCalledTimes(1);
  });

  it('leaves every other auth request to the next step', async () => {
    const forward = vi.fn(async () => rejected('x'));
    const signIn = { action: 'auth:signIn', args: { provider: 'password', params: { flow: 'signIn' } } };
    expect(await settleFailedTokenRefresh(post(signIn), forward, FAST)).toBeNull();
    expect(await settleFailedTokenRefresh(post({ action: 'auth:signOut', args: {} }), forward, FAST)).toBeNull();
    expect(await settleFailedTokenRefresh(post(REFRESH, '/api/other'), forward, FAST)).toBeNull();
    expect(forward).not.toHaveBeenCalled();
  });
});
