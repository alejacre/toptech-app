// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { NextRequest, NextResponse } from 'next/server';
import { snapshotSessionCookies, withSessionCookie } from '@/lib/auth/session-cookie';
import { sessionCookieName } from '@/lib/auth/session-cookie-name';
import { clearAuthCookies } from '@/lib/auth/password-sign-in-proxy';

const ORIGIN = 'https://www.toptech.es';
const JWT = '__Host-__convexAuthJWT';
const COMPANION = '__Host-tt_has_session';

function request(cookies: Record<string, string> = {}, origin = ORIGIN): NextRequest {
  const cookie = Object.entries(cookies)
    .map(([name, value]) => `${name}=${value}`)
    .join('; ');
  return new NextRequest(`${origin}/pricing`, {
    headers: { Host: new URL(origin).host, ...(cookie ? { cookie } : {}) },
  });
}

/** The proxy's order: the snapshot at entry, then the answer. */
function answer(req: NextRequest, response: Response | null): Response {
  return withSessionCookie(snapshotSessionCookies(req), response);
}

/** The companion cookie the response sends, as `set`, `cleared` or `untouched`. */
function companion(response: Response, name = COMPANION): string {
  const header = response.headers.getSetCookie().find((value) => value.startsWith(`${name}=`));
  if (!header) return 'untouched';
  return header.startsWith(`${name}=1;`) ? 'set' : 'cleared';
}

function signedIn(): NextResponse {
  const response = NextResponse.json({ tokens: { token: 'jwt', refreshToken: 'dummy' } });
  response.cookies.set(JWT, 'jwt', { httpOnly: true, secure: true, sameSite: 'lax', path: '/' });
  return response;
}

describe('session companion cookie', () => {
  it('is set as a __Host- cookie readable by the page, with the auth cookies’ lifetime, when a sign-in sets them', () => {
    const response = answer(request(), signedIn());
    expect(companion(response)).toBe('set');
    const header = response.headers.getSetCookie().find((value) => value.startsWith(COMPANION)) ?? '';
    expect(header).toMatch(/Path=\//);
    expect(header).toMatch(/SameSite=Lax/i);
    expect(header).toMatch(/Secure/);
    // A __Host- cookie cannot be set for, or by, a parent domain.
    expect(header).not.toMatch(/HttpOnly|Max-Age|Expires|Domain/i);
  });

  it('keeps the plain name and drops Secure on localhost, like the auth cookies', () => {
    const local = new NextRequest('http://localhost:3141/pricing', { headers: { Host: 'localhost:3141' } });
    const response = NextResponse.next();
    response.cookies.set('__convexAuthJWT', 'jwt', { httpOnly: true, path: '/' });
    const header = answer(local, response)
      .headers.getSetCookie()
      .find((v) => v.startsWith('tt_has_session='));
    expect(sessionCookieName(true)).toBe('tt_has_session');
    expect(header).toMatch(/^tt_has_session=1;/);
    expect(header).not.toMatch(/Secure/);
  });

  it('ignores a plain-named companion off localhost, which a parent domain could plant', () => {
    expect(companion(answer(request({ tt_has_session: '1' }), NextResponse.next()))).toBe('untouched');
    expect(companion(answer(request({ tt_has_session: '1', [JWT]: 'jwt' }), NextResponse.next()))).toBe('set');
  });

  it('is cleared when a sign-out or failed refresh clears the auth cookies', () => {
    const req = request({ [JWT]: 'jwt', [COMPANION]: '1' });
    const response = NextResponse.json({ tokens: null });
    clearAuthCookies(req, response);
    expect(companion(answer(req, response))).toBe('cleared');
  });

  it('is cleared when the browser still has it but no longer has the auth cookie', () => {
    expect(companion(answer(request({ [COMPANION]: '1' }), NextResponse.next()))).toBe('cleared');
  });

  it('is added for a session that predates it', () => {
    expect(companion(answer(request({ [JWT]: 'jwt' }), NextResponse.next()))).toBe('set');
  });

  it('leaves the response untouched when it already matches the session', () => {
    const guest = NextResponse.next();
    expect(answer(request(), guest)).toBe(guest);
    expect(companion(guest)).toBe('untouched');
    const member = NextResponse.next();
    expect(companion(answer(request({ [JWT]: 'jwt', [COMPANION]: '1' }), member))).toBe('untouched');
  });

  // Convex Auth's middleware drops the token from the request it forwards (a foreign
  // Origin); the browser still has the cookie, so its companion must stay.
  it('decides from the cookies the request arrived with, not the ones Convex Auth forwards', () => {
    const req = request({ [JWT]: 'jwt', [COMPANION]: '1' });
    const snapshot = snapshotSessionCookies(req);
    req.cookies.delete(JWT);
    expect(companion(withSessionCookie(snapshot, NextResponse.next()))).toBe('untouched');
  });

  it('follows the last auth cookie the response writes', () => {
    const response = signedIn();
    response.cookies.set(JWT, '', { path: '/', expires: 0 });
    expect(companion(answer(request({ [COMPANION]: '1' }), response))).toBe('cleared');
  });

  it('clears it on a response whose headers cannot be changed', async () => {
    const frozen = await fetch('data:text/plain,ok');
    const response = answer(request({ [COMPANION]: '1' }), frozen);
    expect(companion(response)).toBe('cleared');
    expect(await response.text()).toBe('ok');
  });

  it('clears it when the proxy chain gives no response', () => {
    expect(companion(answer(request({ [COMPANION]: '1' }), null))).toBe('cleared');
  });
});
