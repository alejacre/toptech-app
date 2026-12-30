import { withoutEmailParams } from '@/lib/email/address-mask';

const REDIRECT_BASE = 'https://toptech.local';

/**
 * `value` when it is an internal path, otherwise `fallback`. Email query
 * parameters are left out (the destination stays), so the auth links rendered
 * from it and the page reached after login never carry an address.
 */
export function getSafeInternalRedirect(value: string | null | undefined, fallback = '/job-search'): string {
  if (!value?.startsWith('/')) return fallback;

  try {
    const url = new URL(value, REDIRECT_BASE);
    // Dot segments can collapse to '//host', which the router treats as another site.
    if (url.origin !== REDIRECT_BASE || /^\/[/\\]/.test(url.pathname)) return fallback;
    return withoutEmailParams(`${url.pathname}${url.search}${url.hash}`);
  } catch {
    return fallback;
  }
}

export function getPostAuthRedirect(value: string | null | undefined, fromAdmin = false): string {
  return getSafeInternalRedirect(value, fromAdmin ? '/admin/login' : '/job-search');
}

export function getAuthNavigationHref(
  path: string,
  { redirect, fromAdmin = false }: { redirect?: string | null; fromAdmin?: boolean } = {},
): string {
  const searchParams = new URLSearchParams();
  const safeRedirect = getSafeInternalRedirect(redirect, '');

  if (fromAdmin) searchParams.set('from', 'admin');
  if (safeRedirect) searchParams.set('redirect', safeRedirect);

  const query = searchParams.toString();
  return query ? `${path}?${query}` : path;
}
