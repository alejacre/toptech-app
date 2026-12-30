import { routing } from '@/i18n/routing';

/** Pages that stay up while TŌPTĒCH is closed; each entry covers its subpaths. */
const OPEN_PAGES = [
  '/unsubscribe',
  '/privacy',
  '/cookies',
  '/terms',
  '/contact',
  '/auth/login',
  '/auth/reset-password',
  // Export, deletion and consent withdrawal of existing accounts.
  '/profile/personal',
  '/profile/privacy',
  '/profile/account',
  // An organization owner must hand it over or archive it before deleting the account.
  '/organizations',
  '/admin',
];

/**
 * API routes that stay up. Billing keeps what existing customers and Stripe
 * need (webhook, withdrawal), never checkout. `/api/mcp` answers admin
 * keys only (its route refuses end users while closed).
 */
const OPEN_API = [
  '/api/auth',
  '/api/account',
  '/api/admin',
  '/api/billing/webhook',
  '/api/billing/withdraw',
  '/api/csp-report',
  '/api/error-log',
  '/api/mcp',
  '/api/oauth/revoke',
  '/api/unsubscribe',
];

const LOCALE_PREFIX = new RegExp(`^/(?:${routing.locales.join('|')})(?=/|$)`, 'i');

function isUnder(pathname: string, prefixes: readonly string[]): boolean {
  const path = pathname.toLowerCase();
  return prefixes.some((prefix) => path === prefix || path.startsWith(`${prefix}/`));
}

/** Whether a path keeps working while TŌPTĒCH is closed. Unlisted paths are closed. */
export function isOpenWhileClosed(pathname: string): boolean {
  if (isUnder(pathname, ['/api'])) return isUnder(pathname, OPEN_API);
  const page = pathname.replace(LOCALE_PREFIX, '').replace(/\/$/, '');
  return page === '' || page === '/profile' || isUnder(page, OPEN_PAGES);
}
