// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';
import { NextRequest, NextResponse, type NextFetchEvent } from 'next/server';

// Convex Auth's middleware reads cookies through Next's request scope, which a
// unit test does not have; it stands in as the next step of the proxy chain.
const auth = vi.hoisted(() => {
  const handled = new Response(null, { status: 204 });
  return { handled, middleware: (_request?: NextRequest): Promise<Response> => Promise.resolve(handled) };
});
vi.mock('@convex-dev/auth/nextjs/server', () => ({
  // Late-bound so a test can swap what Convex Auth answers.
  convexAuthNextjsMiddleware: () => (request: NextRequest) => auth.middleware(request),
  createRouteMatcher: () => () => false,
  nextjsMiddlewareRedirect: () => null,
}));
vi.mock('next-intl/middleware', () => ({ default: () => () => null }));

import proxy, { config } from '@/proxy';
import { routing } from '@/i18n/routing';
import { getPostAuthRedirect } from '@/lib/auth/redirect';

const ORIGIN = 'https://www.toptech.es';
const EVENT = {} as NextFetchEvent;
const NAVIGATION = {
  accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
  'sec-fetch-mode': 'navigate',
  'sec-fetch-dest': 'document',
};

function navigate(path: string, method = 'GET'): NextRequest {
  return new NextRequest(`${ORIGIN}${path}`, { method, headers: NAVIGATION });
}

describe('proxy: email addresses in page URLs', () => {
  it.each([
    {
      name: 'an inbound ?email=, keeping the other parameters',
      path: '/mock-interview?utm_source=newsletter&email=ana%40example.com&utm_medium=email',
      location: '/mock-interview?utm_source=newsletter&utm_medium=email',
    },
    {
      name: 'a parameter named Email on a localized page',
      path: '/fr/pricing?Email=ana%40example.com&plan=pro',
      location: '/fr/pricing?plan=pro',
    },
    { name: 'the only parameter', path: '/it?email=ana%40example.com', location: '/it' },
    {
      name: 'a parameter that carries an address under another name',
      path: '/es/contact?to=ana%40example.com&topic=b2b',
      location: '/es/contact?topic=b2b',
    },
    {
      name: 'the email parameter nested in an auth redirect target',
      path: '/en/auth/login?redirect=%2Fen%2Fmock-interview%3Femail%3Dana%2540example.com&from=admin',
      location: '/en/auth/login?redirect=%2Fen%2Fmock-interview&from=admin',
    },
  ])('redirects $name to the same page without it, once', async ({ path, location }) => {
    for (const method of ['GET', 'HEAD']) {
      const response = await proxy(navigate(path, method), EVENT);
      expect(response?.status).toBe(307);
      expect(response?.headers.get('location')).toBe(`${ORIGIN}${location}`);
      // The cleaned URL is final: following it reaches the app instead of looping.
      expect(await proxy(navigate(location, method), EVENT)).toBe(auth.handled);
    }
  });

  it('sends the login page to the nested destination, not the default home', async () => {
    const response = await proxy(
      navigate('/auth/login?redirect=%2Fmock-interview%3Femail%3Dana%2540example.com'),
      EVENT,
    );
    const redirect = new URL(response?.headers.get('location') ?? '').searchParams.get('redirect');
    expect(getPostAuthRedirect(redirect)).toBe('/mock-interview');
  });

  it.each([
    { name: 'an API route', request: navigate('/api/auth?email=ana%40example.com') },
    // Convex Auth exchanges the code first; its redirect keeps the other parameters.
    { name: 'the Convex Auth code exchange', request: navigate('/es?code=4f2a9c&email=ana%40example.com') },
    {
      name: 'a Next.js internal route',
      request: navigate('/_next/image?url=%2Fimages%2Fhero&email=ana%40example.com'),
    },
    { name: 'a static file', request: navigate('/es/brochure.pdf?email=ana%40example.com') },
    {
      name: 'a client-side navigation (RSC fetch)',
      request: new NextRequest(`${ORIGIN}/fr/pricing?email=ana%40example.com`, {
        headers: { accept: '*/*', rsc: '1' },
      }),
    },
    {
      name: 'a form or Server Action POST',
      request: new NextRequest(`${ORIGIN}/fr/pricing?email=ana%40example.com`, { method: 'POST', headers: NAVIGATION }),
    },
    { name: 'a page URL without an address', request: navigate('/fr/pricing?plan=pro&utm_campaign=oto%C3%B1o') },
  ])('hands $name to the auth middleware untouched', async ({ request }) => {
    expect(await proxy(request, EVENT)).toBe(auth.handled);
  });
});

describe('proxy: matcher', () => {
  // Next reads `config` statically, so the locale list there is a literal that
  // cannot come from routing: adding a locale must update both.
  it('runs on the prefixed paths of exactly the routed locales', () => {
    const localeMatcher = config.matcher.find((path) => path.endsWith('/:path*'));
    const locales = localeMatcher?.match(/^\/\(([a-z|-]+)\)\/:path\*$/i)?.[1].split('|');
    expect(locales?.toSorted()).toEqual(routing.locales.toSorted());
  });
});

describe('proxy: /api/auth from an opaque or foreign origin', () => {
  it.each(['null', 'https://evil.example', 'not a url'])(
    'refuses a sign-in POST with Origin %s before Convex Auth parses it',
    async (origin) => {
      const request = new NextRequest(`${ORIGIN}/api/auth`, {
        method: 'POST',
        headers: { origin, 'content-type': 'application/json' },
        body: JSON.stringify({ action: 'auth:signIn', args: {} }),
      });

      const response = await proxy(request, EVENT);

      expect(response?.status).toBe(403);
      expect(await response?.text()).toBe('Invalid origin');
    },
  );

  it('passes a same-origin auth POST on to Convex Auth', async () => {
    const request = new NextRequest(`${ORIGIN}/api/auth`, {
      method: 'POST',
      headers: { origin: ORIGIN, 'content-type': 'application/json' },
      body: JSON.stringify({ action: 'auth:signOut', args: {} }),
    });

    expect(await proxy(request, EVENT)).toBe(auth.handled);
  });

  it('answers a token refresh that Convex Auth rejects as signed out, not as an error', async () => {
    const refresh = () =>
      new NextRequest(`${ORIGIN}/api/auth`, {
        method: 'POST',
        headers: { origin: ORIGIN, 'content-type': 'application/json' },
        body: JSON.stringify({ action: 'auth:signIn', args: { refreshToken: 'dummy' } }),
      });
    const handled = auth.middleware;
    auth.middleware = () => Promise.resolve(Response.json({ error: 'Server Error' }, { status: 400 }));
    try {
      const response = await proxy(refresh(), EVENT);
      expect(response?.status).toBe(200);
      expect(await response?.json()).toEqual({ tokens: null });
    } finally {
      auth.middleware = handled;
    }
    // A refresh that works is Convex Auth's own answer.
    expect(await proxy(refresh(), EVENT)).toBe(auth.handled);
  });
});

// Static pages read the session from browser storage only while this page-readable
// cookie says the browser still has the (httpOnly, session-lifetime) auth cookie.
describe('proxy: session companion cookie', () => {
  const SIGNED_IN_COOKIES =
    '__Host-__convexAuthJWT=jwt; __Host-__convexAuthRefreshToken=refresh; __Host-tt_has_session=1';

  function authPost(action: string, args: Record<string, unknown>): NextRequest {
    return new NextRequest(`${ORIGIN}/api/auth`, {
      method: 'POST',
      headers: { origin: ORIGIN, 'content-type': 'application/json', cookie: SIGNED_IN_COOKIES },
      body: JSON.stringify({ action, args }),
    });
  }

  function companion(response: Response | null | undefined): string | undefined {
    return response?.headers.getSetCookie().find((header) => header.startsWith('__Host-tt_has_session='));
  }

  async function answeredBy(
    convexAuth: (request?: NextRequest) => Response,
    request: NextRequest,
  ): Promise<Response | null | undefined> {
    const handled = auth.middleware;
    auth.middleware = (forwarded) => Promise.resolve(convexAuth(forwarded));
    try {
      return await proxy(request, EVENT);
    } finally {
      auth.middleware = handled;
    }
  }

  it('clears it with the auth cookies on sign-out', async () => {
    const signedOut = () => {
      const response = NextResponse.json(null);
      response.cookies.set('__Host-__convexAuthJWT', '', { path: '/', expires: 0 });
      response.cookies.set('__Host-__convexAuthRefreshToken', '', { path: '/', expires: 0 });
      return response;
    };
    expect(companion(await answeredBy(signedOut, authPost('auth:signOut', {})))).toMatch(
      /^__Host-tt_has_session=;.*Expires=Thu, 01 Jan 1970/,
    );
  });

  it('clears it when a refresh fails and the proxy answers signed out', async () => {
    const failed = () => Response.json({ error: 'Server Error' }, { status: 400 });
    const response = await answeredBy(failed, authPost('auth:signIn', { refreshToken: 'dummy' }));
    expect(await response?.json()).toEqual({ tokens: null });
    expect(companion(response)).toMatch(/^__Host-tt_has_session=;/);
  });

  it('sets it when a sign-in or refresh sets the auth cookie', async () => {
    const refreshed = () => {
      const response = NextResponse.json({ tokens: { token: 'jwt-2', refreshToken: 'dummy' } });
      response.cookies.set('__Host-__convexAuthJWT', 'jwt-2', { path: '/', httpOnly: true, secure: true });
      return response;
    };
    expect(companion(await answeredBy(refreshed, authPost('auth:signIn', { refreshToken: 'dummy' })))).toMatch(
      /^__Host-tt_has_session=1;/,
    );
  });

  it('clears a leftover one on a page load without the auth cookie', async () => {
    const request = new NextRequest(`${ORIGIN}/pricing`, {
      headers: { ...NAVIGATION, cookie: '__Host-tt_has_session=1' },
    });
    expect(companion(await proxy(request, EVENT))).toMatch(/^__Host-tt_has_session=;/);
  });

  // Convex Auth's middleware drops the token from the request it forwards on a foreign
  // Origin; the browser keeps the cookie, so the companion must stay.
  it('keeps it for a session whose token Convex Auth dropped from the forwarded request', async () => {
    const request = new NextRequest(`${ORIGIN}/pricing`, {
      headers: { ...NAVIGATION, origin: 'https://evil.example', cookie: SIGNED_IN_COOKIES },
    });
    const dropsToken = (forwarded?: NextRequest) => {
      forwarded?.cookies.delete('__Host-__convexAuthJWT');
      return NextResponse.next();
    };
    expect(companion(await answeredBy(dropsToken, request))).toBeUndefined();
  });
});
