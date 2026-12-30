// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';
import { NextRequest, NextResponse, type NextFetchEvent } from 'next/server';

type ConvexAuthServer = typeof import('@convex-dev/auth/nextjs/server');

// Convex Auth reads the session cookie through Next's request scope, which a
// unit test does not have, so the proxy's own handler runs with a stub session.
// The package entry imports `server-only`; its route matcher loads on its own.
const session = vi.hoisted(() => ({ authenticated: false, checks: 0 }));
vi.mock('@convex-dev/auth/nextjs/server', async () => {
  const { createRouteMatcher } = await vi.importActual<Pick<ConvexAuthServer, 'createRouteMatcher'>>(
    '../../node_modules/@convex-dev/auth/dist/nextjs/server/routeMatcher.js',
  );
  return {
    createRouteMatcher,
    convexAuthNextjsMiddleware:
      (handler: Parameters<ConvexAuthServer['convexAuthNextjsMiddleware']>[0]) =>
      (request: NextRequest, event: NextFetchEvent) =>
        handler?.(request, {
          event,
          convexAuth: {
            isAuthenticated: async () => {
              session.checks += 1;
              return session.authenticated;
            },
            getToken: async () => undefined,
          },
        }),
    nextjsMiddlewareRedirect: (request: NextRequest, path: string) => NextResponse.redirect(new URL(path, request.url)),
  };
});
vi.mock('next-intl/middleware', () => ({ default: () => () => NextResponse.next() }));
// The proxy takes its locales from routing; 'pt' stands in for the next locale
// added there, so a locale list written into the proxy by hand fails here.
vi.mock('@/i18n/routing', async (importOriginal) => {
  const { routing } = await importOriginal<typeof import('@/i18n/routing')>();
  return { routing: { ...routing, locales: [...new Set([...routing.locales, 'pt'])] } };
});

import proxy from '@/proxy';
import { routing } from '@/i18n/routing';

const ORIGIN = 'https://www.toptech.es';
const EVENT = {} as NextFetchEvent;
// localePrefix 'as-needed': every locale but the default keeps its URL prefix.
const LOCALES = routing.locales.map((locale) => ({
  locale,
  prefix: locale === routing.defaultLocale ? '' : `/${locale}`,
}));

async function visit(path: string, { authenticated }: { authenticated: boolean }) {
  session.authenticated = authenticated;
  session.checks = 0;
  const request = new NextRequest(`${ORIGIN}${path}`, { headers: { accept: 'text/html' } });
  const response = await proxy(request, EVENT);
  return { status: response?.status, location: response?.headers.get('location') };
}

describe('proxy: page redirects', () => {
  it.each([
    ...LOCALES.flatMap(({ locale, prefix }) => [
      { path: `/${locale}/job-search`, landing: prefix || '/' },
      { path: `/${locale}/roadmap`, landing: prefix || '/' },
    ]),
    { path: '/job-search', landing: '/' },
    { path: '/roadmap', landing: '/' },
  ])('sends an anonymous visitor on $path to the landing page in that locale', async ({ path, landing }) => {
    expect(await visit(path, { authenticated: false })).toEqual({ status: 307, location: `${ORIGIN}${landing}` });
  });

  it('lets a signed-in visitor stay on the search home', async () => {
    expect(await visit('/en/job-search', { authenticated: true })).toEqual({ status: 200, location: null });
  });

  it.each([
    ...LOCALES.map(({ locale, prefix }) => ({ path: `/${locale}`, home: `${prefix}/job-search` })),
    { path: '/', home: '/job-search' },
    { path: '/EN', home: '/EN/job-search' },
  ])('sends a signed-in visitor on the landing page $path to the search home', async ({ path, home }) => {
    expect(await visit(path, { authenticated: true })).toEqual({ status: 307, location: `${ORIGIN}${home}` });
  });

  it.each([
    ...LOCALES.map(({ locale, prefix }) => ({
      path: `/${locale}/admin`,
      login: `${prefix}/auth/login?from=admin&redirect=${encodeURIComponent(`/${locale}/admin`)}`,
    })),
    { path: '/admin', login: '/auth/login?from=admin&redirect=%2Fadmin' },
    {
      path: '/en/admin/users?tab=blocked',
      login: `/en/auth/login?from=admin&redirect=${encodeURIComponent('/en/admin/users?tab=blocked')}`,
    },
  ])(
    'sends an anonymous visitor on $path to the login page in that locale, back to that page',
    async ({ path, login }) => {
      expect(await visit(path, { authenticated: false })).toEqual({ status: 307, location: `${ORIGIN}${login}` });
    },
  );

  it.each([
    ...LOCALES.map(({ locale, prefix }) => ({
      path: `/${locale}/organizations/org-1?tab=students`,
      login: `${prefix}/auth/login?redirect=${encodeURIComponent(`/${locale}/organizations/org-1?tab=students`)}`,
    })),
    { path: '/organizations', login: '/auth/login?redirect=%2Forganizations' },
  ])('sends an anonymous visitor on the B2B workspace $path to login, back to it', async ({ path, login }) => {
    expect(await visit(path, { authenticated: false })).toEqual({ status: 307, location: `${ORIGIN}${login}` });
  });
});

describe('proxy: session lookups', () => {
  // isAuthenticated() is a Convex round trip, so pages that never branch on the
  // session (and their RSC prefetches) must not pay for it.
  it.each(['/en/cv-roast', '/pricing', '/fr/resources/abc'])('does not look up the session on %s', async (path) => {
    expect(await visit(path, { authenticated: true })).toEqual({ status: 200, location: null });
    expect(session.checks).toBe(0);
  });

  it.each(['/', '/en/job-search', '/admin', '/en/admin/users'])('looks up the session once on %s', async (path) => {
    await visit(path, { authenticated: true });
    expect(session.checks).toBe(1);
  });
});
