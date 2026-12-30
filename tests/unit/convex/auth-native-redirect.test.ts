// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { api, internal } from '../../../convex/_generated/api';
import { authRedirect, NATIVE_AUTH_REDIRECT } from '../../../convex/lib/authRedirect';
import { makeConvexTest } from '../_convex-test-setup';

/**
 * The native iOS app finishes OAuth on its custom scheme `toptech://auth`.
 * Convex Auth sends the one-time code to whatever `redirectTo` the redirect
 * callback returns, so the callback allows exactly that URL on top of the
 * default SITE_URL rules and nothing else.
 */

const SITE_URL = 'https://www.toptech.es';
const CONVEX_SITE_URL = 'https://native-test.convex.site';

beforeEach(() => {
  vi.stubEnv('SITE_URL', `${SITE_URL}/`);
  vi.stubEnv('CONVEX_SITE_URL', CONVEX_SITE_URL);
});

afterEach(() => {
  vi.unstubAllEnvs();
});

describe('authRedirect', () => {
  it.each([
    ['?locale=en', `${SITE_URL}?locale=en`],
    ['/auth/login', `${SITE_URL}/auth/login`],
    [SITE_URL, SITE_URL],
    [`${SITE_URL}/job-search?x=1`, `${SITE_URL}/job-search?x=1`],
    [`${SITE_URL}?locale=fr`, `${SITE_URL}?locale=fr`],
  ])('keeps the web rule for %s', async (redirectTo, expected) => {
    await expect(authRedirect({ redirectTo })).resolves.toBe(expected);
  });

  it('hands the app its one-time code as toptech://auth/?code=… (the iOS contract)', async () => {
    // Convex Auth's own helper (not a package export), as its OAuth callback uses it.
    const { setURLSearchParam } =
      await import('../../../node_modules/@convex-dev/auth/dist/server/implementation/redirects.js');
    expect(setURLSearchParam(await authRedirect({ redirectTo: NATIVE_AUTH_REDIRECT }), 'code', '12345678')).toBe(
      'toptech://auth/?code=12345678',
    );
  });

  it('allows the native callback exactly', async () => {
    expect(NATIVE_AUTH_REDIRECT).toBe('toptech://auth');
    await expect(authRedirect({ redirectTo: 'toptech://auth' })).resolves.toBe('toptech://auth');
  });

  it('refuses the native callback once the product is closed, and keeps the web one', async () => {
    vi.stubEnv('NEXT_PUBLIC_APP_CLOSED', 'true');
    await expect(authRedirect({ redirectTo: NATIVE_AUTH_REDIRECT })).rejects.toThrow(/Invalid `redirectTo`/);
    await expect(authRedirect({ redirectTo: '/auth/login' })).resolves.toBe(`${SITE_URL}/auth/login`);
  });

  it.each([
    'toptech://auth/',
    'toptech://auth?next=x',
    'toptech://auth#x',
    'toptech://authx',
    'toptech://auth.evil.com',
    'toptech://evil',
    'toptech://user@auth',
    'TOPTECH://auth',
    ' toptech://auth',
    'other://auth',
    'https://evil.example.com',
    `${SITE_URL}.evil.com`,
    'https://toptech.es',
    'javascript:alert(1)',
    '',
  ])('refuses %j', async (redirectTo) => {
    await expect(authRedirect({ redirectTo })).rejects.toThrow(/Invalid `redirectTo`/);
  });
});

describe('native OAuth round trip through Convex Auth', () => {
  it('starts Google sign-in with the native redirect and hands back a verifier', async () => {
    const t = makeConvexTest();

    const result = await t.action(api.auth.signIn, {
      provider: 'google',
      params: { redirectTo: NATIVE_AUTH_REDIRECT },
    });

    expect(result).toMatchObject({ redirect: expect.any(String), verifier: expect.any(String) });
    const redirect = new URL((result as { redirect: string }).redirect);
    expect(`${redirect.origin}${redirect.pathname}`).toBe(`${CONVEX_SITE_URL}/api/auth/signin/google`);
    expect(redirect.searchParams.get('code')).toBe((result as { verifier: string }).verifier);
    expect(redirect.searchParams.get('redirectTo')).toBe(NATIVE_AUTH_REDIRECT);
  });

  it('sends the OAuth callback back to the app scheme', async () => {
    const t = makeConvexTest();

    // No provider state, so the exchange fails and Convex Auth redirects to
    // the destination without a code: enough to see which URL it allowed.
    const response = await t.fetch('/api/auth/callback/google', {
      headers: { Cookie: `__Host-googleRedirectTo=${encodeURIComponent(NATIVE_AUTH_REDIRECT)}` },
      redirect: 'manual',
    });

    expect(response.status).toBe(302);
    expect(response.headers.get('location')).toBe(NATIVE_AUTH_REDIRECT);
  });

  it('never sends the OAuth callback to another scheme', async () => {
    const t = makeConvexTest();
    vi.spyOn(console, 'error').mockImplementation(() => {});

    const outcome = await t
      .fetch('/api/auth/callback/google', {
        headers: { Cookie: `__Host-googleRedirectTo=${encodeURIComponent('evilapp://auth')}` },
        redirect: 'manual',
      })
      .then((response) => response.headers.get('location'))
      .catch(() => 'refused');

    expect(outcome === null || outcome === 'refused').toBe(true);
  });

  it('completes sign-in only with the code and the verifier of the same attempt', async () => {
    vi.stubEnv('JWT_PRIVATE_KEY', await testSigningKey());
    const t = makeConvexTest();
    const verifier = await t.run((ctx) => ctx.db.insert('authVerifiers', { signature: 'sig-native' }));
    const code = await t.mutation(internal.auth.store, {
      args: {
        type: 'userOAuth',
        provider: 'google',
        providerAccountId: 'g-native',
        profile: { email: 'ana@gmail.com', emailVerified: true, name: 'Ana' },
        signature: 'sig-native',
      },
    });

    const otherVerifier = await t.run((ctx) => ctx.db.insert('authVerifiers', {}));
    const wrong = await t.action(api.auth.signIn, { provider: 'google', params: { code }, verifier: otherVerifier });
    expect(wrong).toEqual({ tokens: null });

    const right = await t.action(api.auth.signIn, { provider: 'google', params: { code }, verifier });
    expect(right).toMatchObject({ tokens: { token: expect.any(String), refreshToken: expect.any(String) } });
  });
});

async function testSigningKey(): Promise<string> {
  const { generateKeyPair, exportPKCS8 } = await import('jose');
  const { privateKey } = await generateKeyPair('RS256', { extractable: true });
  return exportPKCS8(privateKey);
}
