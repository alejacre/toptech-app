import { NextRequest, NextResponse } from 'next/server';
import { clearAuthCookies } from '@/lib/auth/password-sign-in-proxy';
import { classifyAuthRequest } from './auth-request';

/**
 * Convex Auth's own verdict on the refresh token itself (unreadable or no
 * longer valid). Retrying cannot change it.
 */
const TOKEN_VERDICT = /can't parse refresh token|invalid refresh token/i;

type Attempt = { kind: 'ok'; response: Response } | { kind: 'token' } | { kind: 'transient' };

async function attempt(forward: () => Promise<Response>, timeoutMs: number): Promise<Attempt> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<null>((resolve) => {
    timer = setTimeout(() => resolve(null), timeoutMs);
  });
  try {
    const response = await Promise.race([forward(), timeout]);
    if (response === null) return { kind: 'transient' };
    if (response.status < 400) return { kind: 'ok', response };
    const message = await response
      .clone()
      .json()
      .then((body: { error?: unknown }) => String(body?.error ?? ''))
      .catch(() => '');
    return TOKEN_VERDICT.test(message) ? { kind: 'token' } : { kind: 'transient' };
  } catch {
    return { kind: 'transient' };
  } finally {
    clearTimeout(timer);
  }
}

interface RefreshOptions {
  /** Pause before the single retry. */
  retryDelayMs?: number;
  /** Longest wait for one attempt before it counts as failed. */
  attemptTimeoutMs?: number;
}

/**
 * The browser's token refresh through the auth proxy, settled so the client
 * never hangs.
 *
 * A revoked or expired session already gets `200 { tokens: null }` from
 * Convex Auth, which the client handles. But when the refresh throws (an
 * unreadable refresh cookie, a backend error or timeout), Convex Auth's proxy
 * answers 400 and clears the cookies; its client turns that into a thrown
 * error, and convex/react 1.48 does not catch a failed token fetch while
 * re-authenticating, so the app stayed on "Cargando..." forever.
 *
 * Here a backend error or timeout gets one short retry; a verdict on the token
 * itself does not. A refresh that still fails is answered `{ tokens: null }`
 * with the cookies cleared: the client drops the session and the page shows
 * its signed-out view. Returns null for every other request.
 */
export async function settleFailedTokenRefresh(
  request: NextRequest,
  forward: (request: NextRequest) => Promise<Response>,
  { retryDelayMs = 300, attemptTimeoutMs = 8_000 }: RefreshOptions = {},
): Promise<Response | null> {
  const body = (await classifyAuthRequest(request))?.refreshBody ?? null;
  if (body === null) return null;
  // Convex Auth reads the body from the request it gets, so each attempt gets its own copy.
  const fresh = () => new NextRequest(request.url, { method: 'POST', headers: request.headers, body });

  let result = await attempt(() => forward(fresh()), attemptTimeoutMs);
  if (result.kind === 'transient') {
    await new Promise((resolve) => setTimeout(resolve, retryDelayMs));
    result = await attempt(() => forward(fresh()), attemptTimeoutMs);
  }
  if (result.kind === 'ok') return result.response;

  const signedOut = NextResponse.json({ tokens: null });
  clearAuthCookies(request, signedOut);
  return signedOut;
}
