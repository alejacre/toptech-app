import { stripLocalePrefix } from '@/i18n/locales';

/**
 * The statically rendered pages (`src/app/[locale]/(public)`, kept equal by
 * tests/unit/lib/auth/session-routes.test.ts): their HTML is the same for every
 * visitor, so they read the session in the browser, from what Convex Auth stored there.
 */
export const BROWSER_SESSION_ROUTES = [
  '/',
  '/contact',
  '/cookies',
  '/diagnostico',
  '/enterprise',
  '/newsletter',
  '/pricing',
  '/privacy',
  '/terms',
  '/unsubscribe',
] as const;

/** Whether an internal path (locale prefix, query and hash allowed) is one of those pages. */
export function readsSessionInBrowser(path: string): boolean {
  const pathname = stripLocalePrefix(new URL(path, 'https://toptech.invalid').pathname).replace(/(.)\/$/, '$1');
  return BROWSER_SESSION_ROUTES.some((route) =>
    route === '/' ? pathname === '/' : pathname === route || pathname.startsWith(`${route}/`),
  );
}
