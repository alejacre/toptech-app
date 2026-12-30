// @vitest-environment node
import { afterEach, describe, expect, it, vi } from 'vitest';
import { NextRequest, type NextFetchEvent } from 'next/server';

const handled = vi.hoisted(() => new Response(null, { status: 204 }));
vi.mock('@convex-dev/auth/nextjs/server', () => ({
  convexAuthNextjsMiddleware: () => () => Promise.resolve(handled),
  createRouteMatcher: () => () => false,
  nextjsMiddlewareRedirect: () => null,
}));
vi.mock('next-intl/middleware', () => ({ default: () => () => null }));

import proxy from '@/proxy';

const ORIGIN = 'https://www.toptech.es';
const send = (path: string, method = 'GET') =>
  proxy(new NextRequest(`${ORIGIN}${path}`, { method }), {} as NextFetchEvent);

afterEach(() => vi.unstubAllEnvs());

describe('proxy while the tools are closed', () => {
  it.each([
    { path: '/pricing', home: '/' },
    { path: '/en/cv-roast?utm_source=x', home: '/en' },
  ])('sends $path to $home', async ({ path, home }) => {
    vi.stubEnv('NEXT_PUBLIC_APP_CLOSED', 'true');
    const response = await send(path);
    expect(response.status).toBe(307);
    expect(response.headers.get('location')).toBe(`${ORIGIN}${home}`);
  });

  it('lets an OAuth return exchange its code before closing the page', async () => {
    vi.stubEnv('NEXT_PUBLIC_APP_CLOSED', 'true');
    expect(await send('/roadmap?auth_return=1&code=4f2a9c')).toBe(handled);
  });

  it('answers 410 on a tool or checkout API route', async () => {
    vi.stubEnv('NEXT_PUBLIC_APP_CLOSED', 'true');
    for (const path of ['/api/roast-cv', '/api/billing/checkout']) {
      const response = await send(path, 'POST');
      expect(response.status).toBe(410);
      expect(await response.json()).toMatchObject({ code: 'APP_CLOSED' });
    }
  });

  it('leaves the legal pages, unsubscribing and the Stripe webhook alone', async () => {
    vi.stubEnv('NEXT_PUBLIC_APP_CLOSED', 'true');
    expect(await send('/privacy')).toBe(handled);
    for (const path of ['/api/unsubscribe', '/api/billing/webhook']) {
      expect((await send(path, 'POST')).headers.get('x-middleware-next')).toBe('1');
    }
  });

  it.each([undefined, 'false', ''])('changes nothing when the switch is %s', async (value) => {
    vi.stubEnv('NEXT_PUBLIC_APP_CLOSED', value);
    expect(await send('/pricing')).toBe(handled);
    expect((await send('/api/roast-cv', 'POST')).headers.get('x-middleware-next')).toBe('1');
  });
});
