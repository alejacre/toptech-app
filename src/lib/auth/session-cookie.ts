import { NextResponse, type NextRequest } from 'next/server';
import { cookieNames, isLocalHost } from './password-sign-in-proxy';
import { sessionCookieName } from './session-cookie-name';

/**
 * A page-readable companion of Convex Auth's httpOnly session cookie, holding no
 * secret: `1` while the browser has a session cookie. The auth cookies are session
 * cookies (no `cookieConfig.maxAge` in src/proxy.ts) the browser drops on close, but
 * the access token Convex Auth keeps in localStorage stays. A statically rendered page
 * reads the session from that storage, so without this cookie the next person on a
 * shared browser would be shown the previous one's session. The cookie is the source
 * of truth: with no companion, the page deletes the stored session first
 * (`sessionHintScript`, `storageWithoutStaleSession` in src/lib/auth/session-hint.ts).
 *
 * Same lifetime and attributes as the auth cookies, minus httpOnly: off localhost a
 * `__Host-` name, Secure, Path=/ and no Domain (`sessionCookieName`). If the auth
 * cookies ever get a `maxAge`, give this one the same.
 */
const EXPIRED = 'Expires=Thu, 01 Jan 1970 00:00:00 GMT';

/** Whether a `Set-Cookie` header expires its cookie (empty value, past date or non-positive Max-Age). */
function clears(header: string): boolean {
  const [pair, ...attributes] = header.split(';');
  if (pair.slice(pair.indexOf('=') + 1).trim() === '') return true;
  return attributes.some((attribute) => {
    const [name, value = ''] = attribute.split('=').map((part) => part.trim());
    if (/^max-age$/i.test(name)) return Number(value) <= 0;
    if (/^expires$/i.test(name)) return Date.parse(value) <= Date.now();
    return false;
  });
}

/** What the response does to the auth token cookie: the last header for it wins. */
function tokenCookieChange(response: Response, tokenCookie: string): 'set' | 'cleared' | null {
  let change: 'set' | 'cleared' | null = null;
  for (const header of response.headers.getSetCookie()) {
    if (header.slice(0, header.indexOf('=')).trim() !== tokenCookie) continue;
    change = clears(header) ? 'cleared' : 'set';
  }
  return change;
}

function appendCookie(response: Response, cookie: string): Response {
  try {
    response.headers.append('set-cookie', cookie);
    return response;
  } catch {
    // Immutable headers (a fetched response): copy it, so the companion is still cleared.
    const copy = new NextResponse(response.body, response);
    copy.headers.append('set-cookie', cookie);
    return copy;
  }
}

/** The session cookies a request arrived with, read before Convex Auth's middleware edits them. */
export interface SessionCookieSnapshot {
  local: boolean;
  hasAuthCookie: boolean;
  hasCompanion: boolean;
}

/**
 * Taken at the proxy's entry: Convex Auth's middleware deletes the token from the
 * request it forwards (a foreign Origin, a refresh), which says nothing about the
 * cookie the browser keeps.
 */
export function snapshotSessionCookies(request: NextRequest): SessionCookieSnapshot {
  const local = isLocalHost(request.headers.get('Host'));
  return {
    local,
    hasAuthCookie: Boolean(request.cookies.get(cookieNames(local).token)?.value),
    hasCompanion: request.cookies.get(sessionCookieName(local))?.value === '1',
  };
}

/**
 * Keeps the companion cookie equal to the session the browser holds after this
 * response: set when the response sets the auth cookie (sign-in, refresh, code
 * exchange) or the browser has one without it; cleared when the response clears the
 * auth cookie (sign-out, failed refresh) or the browser has none. Every proxied
 * request passes here, so a cleared session always clears it.
 */
export function withSessionCookie(
  { local, hasAuthCookie, hasCompanion }: SessionCookieSnapshot,
  response: Response | null | undefined | void,
): Response {
  const change = response ? tokenCookieChange(response, cookieNames(local).token) : null;
  const hasSession = change === null ? hasAuthCookie : change === 'set';
  const result = response ?? NextResponse.next();
  if (change === null && hasSession === hasCompanion) return result;

  const name = sessionCookieName(local);
  const attributes = `Path=/; SameSite=Lax${local ? '' : '; Secure'}`;
  return appendCookie(result, hasSession ? `${name}=1; ${attributes}` : `${name}=; ${attributes}; ${EXPIRED}`);
}
