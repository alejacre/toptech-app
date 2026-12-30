import { resourceIdentifier } from '@/lib/oauth/server';

/**
 * RFC 8707 audience check: the only resource this authorization server issues
 * tokens for is our MCP server. Accepts the canonical identifier plus the apex
 * host and a trailing slash, because connectors send the URL the user typed
 * (toptech.es redirects to www); anything else is `invalid_target`.
 */
export function isOwnResource(resource: string): boolean {
  let requested: URL;
  try {
    requested = new URL(resource);
  } catch {
    return false;
  }
  const canonical = new URL(resourceIdentifier());
  const apex = canonical.hostname.replace(/^www\./, '');
  return (
    requested.protocol === canonical.protocol &&
    (requested.hostname === canonical.hostname || requested.hostname === apex) &&
    requested.port === canonical.port &&
    requested.pathname.replace(/\/$/, '') === canonical.pathname &&
    !requested.search &&
    !requested.hash &&
    !requested.username &&
    !requested.password
  );
}

/** RFC 7636 §4.2: an S256 challenge is 43-128 unreserved characters. */
export function isValidCodeChallenge(challenge: string): boolean {
  return /^[A-Za-z0-9\-._~]{43,128}$/.test(challenge);
}
