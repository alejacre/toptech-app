// @vitest-environment node
import { NextRequest } from 'next/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { GET, POST } from '@/app/api/auth/[...path]/route';

const ORIGINAL_CONVEX_SITE_URL = process.env.CONVEX_SITE_URL;

function context(...path: string[]) {
  return { params: Promise.resolve({ path }) };
}

describe('Convex Auth public proxy', () => {
  beforeEach(() => {
    process.env.CONVEX_SITE_URL = 'https://example.convex.site';
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    if (ORIGINAL_CONVEX_SITE_URL === undefined) {
      delete process.env.CONVEX_SITE_URL;
    } else {
      process.env.CONVEX_SITE_URL = ORIGINAL_CONVEX_SITE_URL;
    }
  });

  it('forwards Google sign-in to the configured Convex site', async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(null, {
        status: 302,
        headers: {
          location: 'https://accounts.google.com/o/oauth2/v2/auth',
          'set-cookie': '__Host-googleOAuthState=value; Path=/; Secure; HttpOnly',
        },
      }),
    );
    vi.stubGlobal('fetch', fetchMock);

    const response = await GET(
      new NextRequest('https://www.toptech.es/api/auth/signin/google?code=verifier', {
        headers: { cookie: '__Host-session=value' },
      }),
      context('signin', 'google'),
    );

    expect(fetchMock).toHaveBeenCalledOnce();
    const [upstreamRequest, options] = fetchMock.mock.calls[0] as [Request, RequestInit];
    expect(upstreamRequest.url).toBe('https://example.convex.site/api/auth/signin/google?code=verifier');
    expect(upstreamRequest.method).toBe('GET');
    expect(upstreamRequest.headers.get('cookie')).toBe('__Host-session=value');
    expect(upstreamRequest.headers.get('host')).toBeNull();
    expect(options).toEqual({ cache: 'no-store', redirect: 'manual' });
    expect(response.status).toBe(302);
    expect(response.headers.get('location')).toBe('https://accounts.google.com/o/oauth2/v2/auth');
    expect(response.headers.get('set-cookie')).toContain('__Host-googleOAuthState=value');
  });

  it('forwards callback POST bodies without following redirects', async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response(null, { status: 307 }));
    vi.stubGlobal('fetch', fetchMock);

    await POST(
      new NextRequest('https://www.toptech.es/api/auth/callback/google', {
        method: 'POST',
        body: 'code=google-code&state=oauth-state',
        headers: { 'content-type': 'application/x-www-form-urlencoded' },
      }),
      context('callback', 'google'),
    );

    const [upstreamRequest] = fetchMock.mock.calls[0] as [Request];
    expect(upstreamRequest.method).toBe('POST');
    expect(upstreamRequest.headers.get('content-type')).toBe('application/x-www-form-urlencoded');
    expect(await upstreamRequest.text()).toBe('code=google-code&state=oauth-state');
  });

  it('rejects paths outside the Convex OAuth surface', async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);

    const response = await GET(
      new NextRequest('https://www.toptech.es/api/auth/arbitrary/google'),
      context('arbitrary', 'google'),
    );

    expect(response.status).toBe(404);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('fails closed when the Convex site URL is missing', async () => {
    delete process.env.CONVEX_SITE_URL;
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);

    const response = await GET(
      new NextRequest('https://www.toptech.es/api/auth/callback/google'),
      context('callback', 'google'),
    );

    expect(response.status).toBe(503);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
