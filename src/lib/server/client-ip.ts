import type { NextRequest } from 'next/server';

/**
 * IPv6 clients usually own a whole /64, so rate-limit buckets key on that
 * prefix; IPv4 (and IPv4-mapped IPv6) addresses are returned as they are.
 */
function rateLimitKey(ip: string): string {
  if (!ip.includes(':')) return ip;
  const mappedV4 = ip.match(/(\d{1,3}(?:\.\d{1,3}){3})$/);
  if (mappedV4) return mappedV4[1];
  const [head, tail] = ip.toLowerCase().split('%')[0].split('::');
  const headGroups = head ? head.split(':') : [];
  const tailGroups = tail ? tail.split(':') : [];
  const missing = tail === undefined ? 0 : 8 - headGroups.length - tailGroups.length;
  const groups = [...headGroups, ...Array<string>(Math.max(0, missing)).fill('0'), ...tailGroups];
  return `${groups
    .slice(0, 4)
    .map((group) => group.replace(/^0+(?=.)/, ''))
    .join(':')}::/64`;
}

/**
 * Client IP for rate limiting. On Vercel only the platform header counts:
 * `x-forwarded-for` and `x-real-ip` can be sent by the client and would let a
 * caller pick its own bucket. Off Vercel (local dev, tests)
 * the usual proxy headers are the only signal.
 */
export function getClientIp(request: NextRequest): string {
  const vercelIp = request.headers.get('x-vercel-forwarded-for');
  if (vercelIp) return rateLimitKey(vercelIp.split(',')[0].trim());
  if (process.env.VERCEL) return 'unknown';

  const forwarded = request.headers.get('x-forwarded-for');
  if (forwarded) return rateLimitKey(forwarded.split(',')[0].trim());

  const realIp = request.headers.get('x-real-ip');
  if (realIp) return rateLimitKey(realIp.trim());

  return 'unknown';
}
