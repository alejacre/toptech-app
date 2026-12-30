/**
 * The page-readable companion of the session cookie (src/lib/auth/session-cookie.ts);
 * `1` while it lives. Off localhost it carries the `__Host-` prefix, like Convex Auth's
 * cookies: the browser then refuses one with a Domain or without Secure, so a parent
 * or sibling domain cannot plant a companion for a session that is not there.
 */
export function sessionCookieName(local: boolean): string {
  return local ? 'tt_has_session' : '__Host-tt_has_session';
}
