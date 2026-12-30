/**
 * Finds email addresses in strings bound for analytics (clicked text, page URLs,
 * hrefs) so they can be masked as `<masked>` or dropped from a query string.
 *
 * The at-sign may be typed or URL-encoded (%40, or %2540 inside a nested URL).
 * The local part is the whole run of RFC 5322 atext, dots and non-ASCII
 * characters (RFC 6531) before it, of any length. Inside a URL the delimiters
 * / ? # & = end the local part, so `?utm_source=x&email=ana%40example.com`
 * keeps `?utm_source=x&email=`. An address with one of them raw in a URL is
 * already split by the URL itself; encoded (%26, %3D...) it is masked whole.
 *
 * Left alone: an at-sign with no local part (`@toptech.es`,
 * `medium.com/@ana.dev`, `@media`) and the CSS classes of autocapture's
 * $elements_chain (`div.@container.flex:nth-child="1"`).
 */

const MAY_HOLD_EMAIL = /@|%(?:25)?40/i;
const AT_SIGN = /@|%(?:25)?40/gi;
const DOMAIN = /[\w\u0080-\uffff-]+(?:\.[\w\u0080-\uffff-]+)*\.[a-z\u0080-\uffff]{2,}/iy;
const LOCAL_PART_CHAR = /[\w.!#$%&'*+/=?^`{|}~\u0080-\uffff-]/;
const URL_DELIMITERS = '/?#&=';
// No address spans whitespace, a double quote or an angle bracket.
const TOKEN = /[^\s"<>]+/g;
const URL_TOKEN = /^(?:[a-z][a-z\d+.-]*:)?\//i;
const MASK = '<masked>';

/** Where the local part before `at` starts, no earlier than `floor`; `at` when there is none. */
function localPartStart(token: string, floor: number, at: number, inUrl: boolean): number {
  let start = at;
  while (start > floor && LOCAL_PART_CHAR.test(token[start - 1])) start--;
  if (!inUrl) return start;
  for (let i = at - 1; i >= start; i--) {
    if (URL_DELIMITERS.includes(token[i])) return i + 1;
  }
  return start;
}

/** `div.@container.flex:` in $elements_chain: an element's classes, then `:` and its attributes. */
function isClassChain(token: string, at: number, end: number): boolean {
  return token[at - 1] === '.' && token[end] === ':';
}

// One left-to-right pass: each local part scan stops at the previous at-sign's
// domain, so a long run of atext (a data URL) costs linear time.
function maskToken(token: string): string {
  if (!MAY_HOLD_EMAIL.test(token)) return token;
  const inUrl = URL_TOKEN.test(token);
  let masked = '';
  let copied = 0;
  let floor = 0;
  for (const at of token.matchAll(AT_SIGN)) {
    DOMAIN.lastIndex = at.index + at[0].length;
    if (!DOMAIN.test(token)) continue;
    const end = DOMAIN.lastIndex;
    const start = localPartStart(token, floor, at.index, inUrl);
    floor = end;
    if (start === at.index || isClassChain(token, at.index, end)) continue;
    masked += token.slice(copied, start) + MASK;
    copied = end;
  }
  return masked + token.slice(copied);
}

export function maskEmailAddresses(text: string): string {
  return MAY_HOLD_EMAIL.test(text) ? text.replace(TOKEN, maskToken) : text;
}

/** A query string name or value as URLSearchParams reads it; null when it is not valid percent-encoding. */
export function decodeQueryComponent(component: string): string | null {
  try {
    return decodeURIComponent(component.replace(/\+/g, ' '));
  } catch {
    return null;
  }
}

/** `param` (`name=value`) with the email parameters of a nested URL value removed; null to drop it whole. */
function withoutEmailParam(param: string): string | null {
  const eq = param.indexOf('=');
  const name = eq === -1 ? param : param.slice(0, eq);
  if (decodeQueryComponent(name)?.toLowerCase() === 'email') return null;
  let cleaned = param;
  const value = eq === -1 ? null : decodeQueryComponent(param.slice(eq + 1));
  if (value !== null) {
    // A redirect target keeps its destination and loses only its own email parameters.
    const nested = withoutEmailParams(value);
    if (nested !== value) cleaned = `${name}=${encodeURIComponent(nested)}`;
  }
  return maskEmailAddresses(cleaned) === cleaned ? cleaned : null;
}

/**
 * `url` without its email query parameters: any parameter named `email` (in any
 * case) or carrying an address. A parameter whose value is a URL, such as a
 * `redirect` target, loses only the email parameters inside that URL, at any
 * depth. Everything else keeps its encoding, so a URL without addresses comes
 * back unchanged.
 */
export function withoutEmailParams(url: string): string {
  return mapQueryParams(url, withoutEmailParam);
}

/**
 * `url` with each raw `name=value` query parameter passed through `mapParam`:
 * a string replaces it, null drops it. The path and hash are kept, and a URL
 * whose parameters all come back unchanged is returned as is.
 */
export function mapQueryParams(url: string, mapParam: (param: string) => string | null): string {
  const hash = url.indexOf('#');
  const queryEnd = hash === -1 ? url.length : hash;
  const queryStart = url.indexOf('?');
  if (queryStart === -1 || queryStart > queryEnd) return url;
  const params = url.slice(queryStart + 1, queryEnd).split('&');
  const cleaned = params.map(mapParam);
  if (cleaned.every((param, i) => param === params[i])) return url;
  const kept = cleaned.filter((param) => param !== null);
  return url.slice(0, queryStart) + (kept.length ? `?${kept.join('&')}` : '') + url.slice(queryEnd);
}
