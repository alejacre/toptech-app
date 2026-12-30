import { promises as dns } from 'node:dns';
import { isIP } from 'node:net';

/**
 * Second SSRF layer for server-side fetches of user-supplied URLs. `isSafeUrl`
 * rejects private hostnames and IP literals by pattern; this resolves the
 * hostname and rejects any answer that points at a private, loopback,
 * link-local, multicast or reserved address (DNS rebinding, `*.nip.io`-style
 * hosts, public names with an internal A record).
 * It runs immediately before every hop.
 */

const PRIVATE_IP_PATTERNS = [
  /^127\./,
  /^169\.254\./,
  /^10\./,
  /^192\.168\./,
  /^172\.(1[6-9]|2[0-9]|3[0-1])\./,
  /^::1$/,
  /^0\.0\.0\.0$/,
  /^0x[0-9a-f]+$/i,
  /^0[0-7]+\.[0-7]+\.[0-7]+\.[0-7]+$/,
  /^::ffff:/i,
  /^\[::ffff:/i,
  /^fc00:/i,
  /^fd[0-9a-f]{2}:/i,
  /^fe80:/i,
];

/**
 * First SSRF layer: an https URL whose hostname is a dotted DNS name, never
 * localhost, a `.local`/`.internal` name or an IP literal. Synchronous; the
 * DNS check below runs after it, before every hop.
 */
export function isSafeUrl(rawUrl: string): boolean {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return false;
  }
  if (parsed.protocol !== 'https:') return false;
  // URL wraps IPv6 literals in brackets ([::1]); strip them so the IPv6
  // private-range patterns below can match.
  const hostname = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (hostname === 'localhost') return false;
  if (hostname.endsWith('.local')) return false;
  if (hostname.endsWith('.internal')) return false;
  if (PRIVATE_IP_PATTERNS.some((p) => p.test(hostname))) return false;
  if (/^\d+$/.test(hostname)) return false;
  // Any remaining IPv6 literal (contains ':') that wasn't matched as a known
  // private range is rejected — we only allow dotted DNS hostnames.
  if (hostname.includes(':')) return false;
  if (!hostname.includes('.')) return false;
  return true;
}

function ipv4ToInt(ip: string): number {
  return ip.split('.').reduce((acc, octet) => acc * 256 + Number(octet), 0) >>> 0;
}

function inCidr4(ip: string, cidr: string): boolean {
  const [base, bitsRaw] = cidr.split('/');
  const bits = Number(bitsRaw);
  const mask = bits === 0 ? 0 : (~0 << (32 - bits)) >>> 0;
  return (ipv4ToInt(ip) & mask) === (ipv4ToInt(base) & mask);
}

const PRIVATE_V4 = [
  '0.0.0.0/8', // "this" network
  '10.0.0.0/8',
  '100.64.0.0/10', // carrier-grade NAT
  '127.0.0.0/8',
  '169.254.0.0/16', // link-local, cloud metadata
  '172.16.0.0/12',
  '192.0.0.0/24',
  '192.0.2.0/24', // TEST-NET-1
  '192.168.0.0/16',
  '198.18.0.0/15', // benchmarking
  '198.51.100.0/24', // TEST-NET-2
  '203.0.113.0/24', // TEST-NET-3
  '224.0.0.0/4', // multicast
  '240.0.0.0/4', // reserved + broadcast
];

/** Expand an IPv6 address to 8 lowercase hextets (handles `::` and v4-mapped). */
function expandIpv6(ip: string): string[] | null {
  let addr = ip.toLowerCase();
  // Embedded IPv4 (::ffff:1.2.3.4) → convert the tail to two hextets.
  const v4Tail = addr.match(/:(\d+\.\d+\.\d+\.\d+)$/);
  if (v4Tail) {
    const n = ipv4ToInt(v4Tail[1]);
    addr = addr.slice(0, -v4Tail[1].length) + ((n >>> 16).toString(16) + ':' + (n & 0xffff).toString(16));
  }
  const [head, tail = ''] = addr.split('::');
  const headParts = head ? head.split(':') : [];
  const tailParts = tail ? tail.split(':') : [];
  const missing = 8 - headParts.length - tailParts.length;
  if (missing < 0 || (addr.includes('::') && missing < 1 && !addr.endsWith('::'))) return null;
  return [...headParts, ...Array(Math.max(missing, 0)).fill('0'), ...tailParts].map((h) => h.padStart(4, '0'));
}

function isPublicIpv6(ip: string): boolean {
  const hextets = expandIpv6(ip);
  if (!hextets) return false;
  const first = parseInt(hextets[0], 16);
  const all = hextets.join('');
  if (all === '0'.repeat(32)) return false; // ::
  if (all === '0'.repeat(31) + '1') return false; // ::1
  // IPv4-mapped (::ffff:a.b.c.d) and IPv4-compatible: judge the embedded v4.
  if (hextets.slice(0, 5).every((h) => h === '0000') && (hextets[5] === 'ffff' || hextets[5] === '0000')) {
    const v4 = `${parseInt(hextets[6], 16) >> 8}.${parseInt(hextets[6], 16) & 0xff}.${parseInt(hextets[7], 16) >> 8}.${parseInt(hextets[7], 16) & 0xff}`;
    return isPublicIpv4(v4);
  }
  if ((first & 0xfe00) === 0xfc00) return false; // fc00::/7 unique local
  if ((first & 0xffc0) === 0xfe80) return false; // fe80::/10 link-local
  if ((first & 0xffc0) === 0xfec0) return false; // fec0::/10 site-local (deprecated)
  if ((first & 0xff00) === 0xff00) return false; // ff00::/8 multicast
  if (hextets[0] === '2001' && hextets[1] === '0db8') return false; // documentation
  if (hextets[0] === '0064' && hextets[1] === 'ff9b') {
    // 64:ff9b::/96 NAT64: judge the embedded v4.
    const v4 = `${parseInt(hextets[6], 16) >> 8}.${parseInt(hextets[6], 16) & 0xff}.${parseInt(hextets[7], 16) >> 8}.${parseInt(hextets[7], 16) & 0xff}`;
    return isPublicIpv4(v4);
  }
  return true;
}

function isPublicIpv4(ip: string): boolean {
  return !PRIVATE_V4.some((cidr) => inCidr4(ip, cidr));
}

/** True only for globally routable unicast addresses. Unknown formats are not public. */
function isPublicIpAddress(ip: string): boolean {
  const version = isIP(ip);
  if (version === 4) return isPublicIpv4(ip);
  if (version === 6) return isPublicIpv6(ip);
  return false;
}

export class UnsafeHostError extends Error {
  constructor(hostname: string) {
    super(`unsafe_host: ${hostname}`);
    this.name = 'UnsafeHostError';
  }
}

/**
 * Resolve `hostname` and throw `UnsafeHostError` unless every returned
 * address is public. IP literals are judged directly. Resolution failures
 * are also treated as unsafe (nothing to fetch anyway).
 */
export async function assertResolvesToPublicAddress(hostname: string): Promise<void> {
  const literal = hostname.replace(/^\[|\]$/g, '');
  if (isIP(literal)) {
    if (!isPublicIpAddress(literal)) throw new UnsafeHostError(hostname);
    return;
  }
  let addresses: { address: string }[];
  try {
    addresses = await dns.lookup(hostname, { all: true, verbatim: true });
  } catch {
    throw new UnsafeHostError(hostname);
  }
  if (addresses.length === 0 || addresses.some((entry) => !isPublicIpAddress(entry.address))) {
    throw new UnsafeHostError(hostname);
  }
}
