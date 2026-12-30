// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
import { ConvexError } from 'convex/values';

// A plain stand-in, not vi.fn: vitest reports an error thrown inside a vi.fn
// implementation as a test failure even when the caller catches it.
const convex = vi.hoisted(() => ({
  calls: [] as unknown[][],
  impl: (async () => ({})) as (...args: unknown[]) => Promise<unknown>,
}));
vi.mock('convex/nextjs', () => ({
  fetchAction: (...args: unknown[]) => {
    convex.calls.push(args);
    return convex.impl(...args);
  },
}));

import { proxyPasswordSignIn } from '@/lib/auth/password-sign-in-proxy';

const ORIGIN = 'https://www.toptech.es';
const SIGN_IN = {
  action: 'auth:signIn',
  args: { provider: 'password', params: { email: 'ana@example.com', password: 'x', flow: 'signIn' } },
};

function post(body: unknown): NextRequest {
  return new NextRequest(`${ORIGIN}/api/auth`, {
    method: 'POST',
    headers: { Host: 'www.toptech.es', Origin: ORIGIN, 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
}

beforeEach(() => {
  convex.calls = [];
  convex.impl = async () => ({});
});

describe('password sign-in proxy', () => {
  it('keeps the ConvexError code that production strips from the message', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    convex.impl = async () => {
      throw Object.assign(new ConvexError('INVALID_CREDENTIALS'), { message: '[Request ID: 1] Server Error' });
    };
    const response = await proxyPasswordSignIn(post(SIGN_IN), SIGN_IN.args);
    expect(response?.status).toBe(400);
    expect(await response?.json()).toEqual({ error: '[Request ID: 1] Server Error\nINVALID_CREDENTIALS' });
    // Same as Convex Auth's proxy: a failed sign-in clears the session cookies.
    expect(response?.headers.get('set-cookie')).toContain('__Host-__convexAuthJWT=;');
  });

  it('passes any other error message through unchanged', async () => {
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {});
    convex.impl = async () => {
      throw new Error('[Request ID: 2] Server Error');
    };
    const response = await proxyPasswordSignIn(post(SIGN_IN), SIGN_IN.args);
    expect(await response?.json()).toEqual({ error: '[Request ID: 2] Server Error' });
    expect(logged).toHaveBeenCalled();
  });

  it('stores the tokens in httpOnly cookies and gives the client a dummy refresh token', async () => {
    convex.impl = async () => ({ tokens: { token: 'jwt', refreshToken: 'secret-refresh' } });
    const response = await proxyPasswordSignIn(post(SIGN_IN), SIGN_IN.args);
    expect(await response?.json()).toEqual({ tokens: { token: 'jwt', refreshToken: 'dummy' } });
    const cookies = response?.headers.get('set-cookie') ?? '';
    expect(cookies).toContain('__Host-__convexAuthJWT=jwt');
    expect(cookies).toContain('__Host-__convexAuthRefreshToken=secret-refresh');
    expect(cookies).toMatch(/HttpOnly/i);
    expect(cookies).toMatch(/Secure/i);
    expect(convex.calls).toEqual([[expect.anything(), SIGN_IN.args, {}]]);
  });

  it('uses plain cookie names without Secure on localhost, and sends an existing session token', async () => {
    convex.impl = async () => ({ tokens: null });
    const request = new NextRequest('http://localhost:3000/api/auth', {
      method: 'POST',
      headers: {
        Host: 'localhost:3000',
        Origin: 'http://localhost:3000',
        cookie: '__convexAuthJWT=old-jwt',
        'content-type': 'application/json',
      },
      body: JSON.stringify(SIGN_IN),
    });
    const response = await proxyPasswordSignIn(request, SIGN_IN.args);
    expect(await response?.json()).toEqual({ tokens: null });
    const cookies = response?.headers.get('set-cookie') ?? '';
    expect(cookies).toContain('__convexAuthJWT=;');
    expect(cookies).not.toContain('__Host-');
    expect(cookies).not.toMatch(/Secure/i);
    expect(convex.calls).toEqual([[expect.anything(), SIGN_IN.args, { token: 'old-jwt' }]]);
  });

  it('returns the started result when a code was sent instead', async () => {
    convex.impl = async () => ({ started: true });
    const response = await proxyPasswordSignIn(post(SIGN_IN), SIGN_IN.args);
    expect(await response?.json()).toEqual({ started: true });
  });
});
