/**
 * Redirect-URI policy for OAuth dynamic client registration.
 * Shared by `/api/oauth/register` (clean 400s) and `oauth.registerClient` (the
 * authoritative check), and by the consent screen, which shows where the
 * authorization code will be sent.
 *
 * Accepted: `https://` URLs on a public host name, and `http://` loopback URLs
 * (`localhost`, `127.0.0.1`, `[::1]`, any port) for native clients such as
 * Codex, Claude Code or Kiro (RFC 8252 §7.3). Rejected: every other scheme
 * (custom schemes, plain http, `javascript:`, `data:`), userinfo, fragments,
 * and anything that does not parse.
 */

const MAX_REDIRECT_URIS = 10;
const MAX_REDIRECT_URI_LENGTH = 512;
const MAX_CLIENT_NAME_LENGTH = 80;

const LOOPBACK_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]']);

/**
 * Hosts of the connectors the MCP guide documents or that are registered in
 * production today. The consent screen marks every other https host as an
 * unverified app. The client name is self-declared and proves nothing; the
 * redirect host is where the code goes.
 */
const KNOWN_REDIRECT_HOSTS = new Set([
  'claude.ai',
  'claude.com',
  'chatgpt.com',
  'app.notion.com',
  'www.perplexity.ai',
  'www.perplexity.com',
]);

type RedirectKind = 'known' | 'loopback' | 'unverified';

type RedirectCheck = { ok: true; kind: RedirectKind; host: string } | { ok: false; reason: string };

export function checkRedirectUri(uri: string): RedirectCheck {
  if (uri.length === 0 || uri.length > MAX_REDIRECT_URI_LENGTH) return { ok: false, reason: 'length' };
  let url: URL;
  try {
    url = new URL(uri);
  } catch {
    return { ok: false, reason: 'unparseable' };
  }
  if (url.username || url.password) return { ok: false, reason: 'userinfo' };
  if (url.hash || uri.includes('#')) return { ok: false, reason: 'fragment' };
  const host = url.hostname.toLowerCase();

  if (url.protocol === 'http:') {
    if (!LOOPBACK_HOSTS.has(host)) return { ok: false, reason: 'http_not_loopback' };
    return { ok: true, kind: 'loopback', host };
  }
  if (url.protocol !== 'https:') return { ok: false, reason: 'scheme' };
  // A public name is required: no bare labels ("intranet") and no loopback
  // over https, which would bypass the native-client rules above.
  if (!host.includes('.') || LOOPBACK_HOSTS.has(host)) return { ok: false, reason: 'host' };
  return { ok: true, kind: KNOWN_REDIRECT_HOSTS.has(host) ? 'known' : 'unverified', host };
}

/** Validate a whole registration; returns the first problem or null. */
export function validateRedirectUris(uris: readonly string[]): string | null {
  if (uris.length === 0) return 'redirect_uris is required';
  if (uris.length > MAX_REDIRECT_URIS) return `At most ${MAX_REDIRECT_URIS} redirect_uris are allowed`;
  for (const uri of uris) {
    const check = checkRedirectUri(uri);
    if (!check.ok) {
      return `Invalid redirect_uri (must be https on a public host, or http on localhost/127.0.0.1/[::1]): ${uri.slice(0, 100)}`;
    }
  }
  return null;
}

/** Trim, strip control characters and cap a self-declared client name. */
export function sanitizeClientName(name: unknown): string | undefined {
  if (typeof name !== 'string') return undefined;
  const cleaned = name.replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2066-\u2069]/g, '').trim();
  return cleaned ? cleaned.slice(0, MAX_CLIENT_NAME_LENGTH) : undefined;
}
