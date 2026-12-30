/**
 * Canonical public origin of the app and of the OAuth authorization server.
 * MUST be the final host (no redirect): toptech.es 307-redirects to www, which
 * would break PKCE/state on /token and the /authorize callback and costs every
 * link an extra hop. Overridable via NEXT_PUBLIC_APP_URL for previews.
 */
export function publicOrigin(): string {
  const raw = process.env.NEXT_PUBLIC_APP_URL ?? 'https://www.toptech.es';
  return raw.replace(/\/$/, '');
}

/** The MCP resource identifier (RFC 8707 / RFC 9728 canonical URI). */
export function resourceIdentifier(): string {
  return `${publicOrigin()}/api/mcp`;
}

/** A localized page of the web app on the canonical origin, e.g. `appUrl('es', '/salary')`. */
export function appUrl(locale: string, path: string): string {
  return `${publicOrigin()}/${locale}${path}`;
}
