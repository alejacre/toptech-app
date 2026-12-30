import { sessionCookieName } from './session-cookie-name';

/**
 * A statically rendered page cannot know whether its visitor is signed in, so its
 * server HTML is the guest view, and its session is read from Convex Auth's browser
 * storage. That storage outlives the auth cookies (session cookies), so the
 * page-readable companion cookie `tt_has_session` (src/lib/auth/session-cookie.ts) is
 * the source of truth: without it the stored session is deleted before anything reads
 * it, so the next person on a shared browser is a guest (fail closed).
 *
 * Before the first paint, `sessionHintScript` does that and marks `<html>` when a
 * session is stored; CSS then swaps the guest-only markup of a pending page for a
 * neutral placeholder (`SessionPendingGuard`). `storageWithoutStaleSession` does
 * the same before the browser auth provider mounts (a client-side navigation runs no
 * head script), and `setSessionHint` keeps the mark equal to the settled session.
 */
export const SESSION_HINT_ATTRIBUTE = 'data-session';

/** Convex Auth's storage keys (`<name>_` + namespace without symbols) for the access and refresh tokens. */
export function sessionStorageKeys(namespace: string): { token: string; refreshToken: string } {
  const suffix = namespace.replace(/[^a-zA-Z0-9]/g, '');
  return { token: `__convexAuthJWT_${suffix}`, refreshToken: `__convexAuthRefreshToken_${suffix}` };
}

/**
 * The companion's pattern in `document.cookie`. Over https only the `__Host-` name
 * counts (the browser refuses it from another domain); the plain name is localhost's.
 */
function sessionCookiePattern(secure: boolean): string {
  return `(?:^|;\\s*)${sessionCookieName(!secure)}=1(?:;|$)`;
}

/** Whether `document.cookie` holds the companion of a live session cookie, for this page's protocol. */
export function hasSessionCookie(cookies: string, secure: boolean): boolean {
  return new RegExp(sessionCookiePattern(secure)).test(cookies);
}

/**
 * The storage the browser auth provider may read: localStorage while the session
 * cookie lives, otherwise localStorage after deleting the stored session; `null`
 * (Convex Auth keeps the session in memory, so it starts signed out) when storage
 * cannot be cleared.
 */
export function storageWithoutStaleSession(namespace: string): Storage | null {
  if (hasSessionCookie(document.cookie, window.location.protocol === 'https:')) return window.localStorage;
  document.documentElement.removeAttribute(SESSION_HINT_ATTRIBUTE);
  const keys = sessionStorageKeys(namespace);
  try {
    window.localStorage.removeItem(keys.token);
    window.localStorage.removeItem(keys.refreshToken);
    return window.localStorage;
  } catch (error) {
    console.warn('[auth] Browser storage unavailable; starting signed out:', error);
    return null;
  }
}

/**
 * The inline `<head>` script, the same rule as `storageWithoutStaleSession` plus
 * the mark: key names only, never a token, and unreadable storage leaves no mark.
 */
export function sessionHintScript(namespace: string): string {
  const keys = sessionStorageKeys(namespace);
  const [token, refreshToken, attribute, securePattern, localPattern] = [
    keys.token,
    keys.refreshToken,
    SESSION_HINT_ATTRIBUTE,
    sessionCookiePattern(true),
    sessionCookiePattern(false),
  ].map((value) => JSON.stringify(value));
  return (
    `(function(){var d=document.documentElement;try{` +
    `var p=location.protocol==="https:"?${securePattern}:${localPattern};` +
    `if(new RegExp(p).test(document.cookie)){if(localStorage.getItem(${token})!==null)d.setAttribute(${attribute},"")}` +
    `else{d.removeAttribute(${attribute});localStorage.removeItem(${token});localStorage.removeItem(${refreshToken})}` +
    `}catch(e){d.removeAttribute(${attribute})}})()`
  );
}

/** Sets or clears the mark; called once Convex Auth knows the session. */
export function setSessionHint(hasSession: boolean): void {
  document.documentElement.toggleAttribute(SESSION_HINT_ATTRIBUTE, hasSession);
}
