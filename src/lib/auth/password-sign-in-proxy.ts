import { NextResponse, type NextRequest } from 'next/server';
import { ConvexError } from 'convex/values';
import { fetchAction } from 'convex/nextjs';
import type { FunctionReference } from 'convex/server';

/**
 * Password sign-in through the Next.js auth proxy, answered here instead of by
 * Convex Auth's own proxy. Its proxy forwards only `error.message`, which
 * production redacts to "Server Error", so the login form could never tell a
 * wrong password (`INVALID_CREDENTIALS` from convex/lib/authCredentials.ts)
 * from any other failure. This copies its signIn branch for the password
 * `signIn` flow and appends the ConvexError data to the message. Every other
 * auth request (sign-up, reset, codes, OAuth, refresh, sign-out) still goes
 * through Convex Auth's proxy.
 *
 * Mirrors @convex-dev/auth 0.0.99 `nextjs/server/proxy.js` and `cookies.js`:
 * same cookie names and options, the refresh token stays in an httpOnly
 * cookie and the client gets a dummy. Re-check both when upgrading.
 */

type SignInResult = { tokens?: { token: string; refreshToken: string } | null; redirect?: string };

// auth:signIn is Convex Auth's action, not in our generated API.
const signInAction = 'auth:signIn' as unknown as FunctionReference<
  'action',
  'public',
  Record<string, unknown>,
  SignInResult
>;

/** Convex Auth's test for a local host, where its cookies have no `__Host-` prefix and no `Secure`. */
export function isLocalHost(host: string | null): boolean {
  return /(localhost|127\.0\.0\.1):\d+/.test(host ?? '');
}

type Tokens = { token: string; refreshToken: string };

/** Convex Auth's cookie names. */
export function cookieNames(local: boolean) {
  const prefix = local ? '' : '__Host-';
  return {
    token: `${prefix}__convexAuthJWT`,
    refreshToken: `${prefix}__convexAuthRefreshToken`,
    verifier: `${prefix}__convexAuthOAuthVerifier`,
  };
}

function setAuthCookies(request: NextRequest, response: NextResponse, tokens: Tokens | null): void {
  const local = isLocalHost(request.headers.get('Host'));
  const names = cookieNames(local);
  const options = { secure: !local, httpOnly: true, sameSite: 'lax' as const, path: '/' };
  const writeCookie = (name: string, value: string | null) =>
    value === null
      ? response.cookies.set(name, '', { ...options, expires: 0 })
      : response.cookies.set(name, value, options);
  writeCookie(names.token, tokens?.token ?? null);
  writeCookie(names.refreshToken, tokens?.refreshToken ?? null);
  writeCookie(names.verifier, null);
}

/** Expires the session cookies on `response`, as Convex Auth does when a sign-in or refresh fails. */
export function clearAuthCookies(request: NextRequest, response: NextResponse): void {
  setAuthCookies(request, response, null);
}

/** The string data of a ConvexError, read by shape so a second copy of `convex` still matches. */
function convexErrorCode(error: unknown): string | null {
  if (error instanceof ConvexError && typeof error.data === 'string') return error.data;
  const data = (error as { data?: unknown } | null)?.data;
  return error instanceof Error && error.name === 'ConvexError' && typeof data === 'string' ? data : null;
}

/**
 * The response to a password sign-in: `args` are the `signIn` args
 * `classifyAuthRequest` found. The proxy has already refused cross-origin
 * /api/auth requests.
 */
export async function proxyPasswordSignIn(request: NextRequest, args: Record<string, unknown>): Promise<Response> {
  const token = request.cookies.get(cookieNames(isLocalHost(request.headers.get('Host'))).token)?.value;
  let result: SignInResult;
  try {
    result = await fetchAction(signInAction, args, token ? { token } : {});
  } catch (error) {
    // Logged like Convex Auth's proxy does, so a failing sign-in stays visible server-side.
    console.error('Hit error while running `auth:signIn`:', error instanceof Error ? error.message : error);
    const message = error instanceof Error ? error.message : String(error);
    const data = convexErrorCode(error);
    const response = NextResponse.json({ error: data ? `${message}\n${data}` : message }, { status: 400 });
    setAuthCookies(request, response, null);
    return response;
  }

  if (result.tokens !== undefined) {
    const response = NextResponse.json({
      tokens: result.tokens !== null ? { token: result.tokens.token, refreshToken: 'dummy' } : null,
    });
    setAuthCookies(request, response, result.tokens);
    return response;
  }
  // A code was sent (unverified email): no tokens yet, nothing to store.
  return NextResponse.json(result);
}
