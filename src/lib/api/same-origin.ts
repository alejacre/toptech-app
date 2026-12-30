import type { NextRequest } from 'next/server';

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

/**
 * True for a state-changing request whose `Origin` is another site (including
 * a sibling subdomain, which `SameSite=Lax` cookies do not stop). Browsers send
 * `Origin` on every cross-origin POST, so a missing header is a same-origin or
 * non-browser call.
 */
export function isCrossOriginRequest(request: NextRequest): boolean {
  if (SAFE_METHODS.has(request.method)) return false;
  const origin = request.headers.get('origin');
  if (origin === null) return false;
  try {
    return new URL(origin).host !== request.nextUrl.host;
  } catch {
    return true;
  }
}
