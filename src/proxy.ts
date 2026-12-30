import { NextResponse, type NextFetchEvent, type NextRequest } from 'next/server';
import {
  convexAuthNextjsMiddleware,
  createRouteMatcher,
  nextjsMiddlewareRedirect,
} from '@convex-dev/auth/nextjs/server';
import createMiddleware from 'next-intl/middleware';
import { routing } from './i18n/routing';
import { isAppClosed } from './lib/app-closed/flag';
import { isOpenWhileClosed } from './lib/app-closed/routes';
import { isB2BWorkspacePath } from './lib/b2b/access';
import { limitAuthEmailByIp } from './lib/auth/auth-email-ip-limit';
import { proxyPasswordSignIn } from './lib/auth/password-sign-in-proxy';
import { settleFailedTokenRefresh } from './lib/auth/token-refresh-proxy';
import { classifyAuthRequest } from './lib/auth/auth-request';
import { withoutEmailParams } from './lib/email/address-mask';
import { getAuthNavigationHref } from './lib/auth/redirect';
import { isCrossOriginRequest } from './lib/api/same-origin';
import { snapshotSessionCookies, withSessionCookie } from './lib/auth/session-cookie';

const handleI18nRouting = createMiddleware(routing);

const ANY_LOCALE = `(${routing.locales.join('|')})`;
// localePrefix 'as-needed': every locale but the default keeps its URL prefix.
// Case-insensitive like the route matchers; next-intl then fixes the casing.
const LOCALE_PREFIX = new RegExp(
  `^/(${routing.locales.filter((locale) => locale !== routing.defaultLocale).join('|')})(?=/|$)`,
  'i',
);

/** The URL prefix of the page's locale (`/en`), or '' for the default locale. */
function localePrefix(pathname: string): string {
  return pathname.match(LOCALE_PREFIX)?.[0] ?? '';
}

/**
 * The login page in the locale of the page a signed-out visitor asked for,
 * back to that page afterwards; the redirect is sanitized like every auth link
 * (internal path, no email parameters).
 */
function loginRedirect(request: NextRequest, { fromAdmin = false } = {}): NextResponse {
  const { pathname, search } = request.nextUrl;
  const href = getAuthNavigationHref(`${localePrefix(pathname)}/auth/login`, {
    redirect: `${pathname}${search}`,
    fromAdmin,
  });
  return nextjsMiddlewareRedirect(request, href);
}

const isHomePage = createRouteMatcher(['/', `/${ANY_LOCALE}`]);
const isRoadmap = createRouteMatcher([
  '/roadmap',
  `/${ANY_LOCALE}/roadmap`,
  '/job-search',
  `/${ANY_LOCALE}/job-search`,
]);
const isAdminArea = createRouteMatcher(['/admin(.*)', `/${ANY_LOCALE}/admin(.*)`]);

const authMiddleware = convexAuthNextjsMiddleware(async (request, { convexAuth }) => {
  // Skip i18n routing for API routes
  if (request.nextUrl.pathname.startsWith('/api/')) {
    return NextResponse.next();
  }

  const pathname = request.nextUrl.pathname;
  const isAdmin = isAdminArea(request);
  const isB2B = isB2BWorkspacePath(pathname);
  const isHome = isHomePage(request);
  const isSearchHome = isRoadmap(request);
  // Only these four route groups branch on the session, and checking it is a
  // Convex round trip, so every other navigation (and RSC prefetch) skips it.
  if (!isAdmin && !isB2B && !isHome && !isSearchHome) return handleI18nRouting(request);

  const authenticated = await convexAuth.isAuthenticated();

  // Admin shell is never served to anonymous visitors; the (protected) layout
  // then checks the admin role server-side for authenticated users.
  if (isAdmin && !authenticated) {
    return loginRedirect(request, { fromAdmin: true });
  }

  if (isB2B && !authenticated) return loginRedirect(request);

  // Redirect authenticated users from landing to their search home (closed: the home is all there is)
  if (isHome && authenticated && !isAppClosed()) {
    return nextjsMiddlewareRedirect(request, `${localePrefix(pathname)}/job-search`);
  }

  // Redirect unauthenticated users from the search home (and its old Roadmap path) to landing
  if (isSearchHome && !authenticated) {
    return nextjsMiddlewareRedirect(request, localePrefix(pathname) || '/');
  }

  return handleI18nRouting(request);
});

/**
 * Redirects (307) a page navigation whose query carries an email address (an
 * inbound `?email=` link, a `redirect` nesting one) to the same URL without it,
 * before any HTML or analytics script sees it; no page reads one. API routes,
 * static files, RSC fetches and Convex Auth's `?code=` exchange pass through;
 * the request after the exchange's redirect is cleaned here.
 */
function redirectWithoutEmailParams(request: NextRequest): NextResponse | null {
  const { pathname, search, searchParams } = request.nextUrl;
  const isPageNavigation =
    (request.method === 'GET' || request.method === 'HEAD') && !!request.headers.get('accept')?.includes('text/html');
  if (!isPageNavigation || searchParams.get('code')) return null;
  if (pathname.startsWith('/api/') || pathname.startsWith('/_next/') || pathname.includes('.')) return null;
  const cleaned = withoutEmailParams(search);
  if (cleaned === search) return null;
  const url = request.nextUrl.clone();
  url.search = cleaned;
  return NextResponse.redirect(url, 307);
}

/**
 * Refuses a cross-origin POST to /api/auth here: Convex Auth's own check parses
 * the Origin with `new URL`, so an opaque `Origin: null` reached it as a 500.
 */
function refuseCrossOriginAuth(request: NextRequest): Response | null {
  if (request.nextUrl.pathname.replace(/\/$/, '') !== '/api/auth') return null;
  return isCrossOriginRequest(request) ? new Response('Invalid origin', { status: 403 }) : null;
}

/**
 * The /api/auth POSTs our proxy handles before Convex Auth's, classified once
 * here (cross-origin ones were refused before): an email-sending
 * flow is first held to the per-IP budget; the password sign-in is answered
 * here so it keeps its error code; a token refresh is settled so its failure
 * reads as "signed out". Null lets the request go on to Convex Auth.
 */
async function handleAuthPost(request: NextRequest, event: NextFetchEvent): Promise<Response | null> {
  const auth = await classifyAuthRequest(request);
  if (!auth) return null;
  if (auth.sendsEmail) {
    const limited = await limitAuthEmailByIp(request);
    if (limited) return limited;
  }
  if (auth.passwordSignIn) return proxyPasswordSignIn(request, auth.passwordSignIn);
  if (auth.refreshBody !== null) {
    return settleFailedTokenRefresh(
      request,
      async (attempt) => (await authMiddleware(attempt, event)) ?? NextResponse.next(),
    );
  }
  return null;
}

/**
 * While the tools are closed (`isAppClosed`): 410 for their API routes and a
 * redirect home for their pages; null for everything that stays open.
 */
function refuseClosedApp(request: NextRequest): Response | null {
  const { pathname, searchParams } = request.nextUrl;
  if (!isAppClosed() || isOpenWhileClosed(pathname)) return null;
  if (pathname.startsWith('/api/')) {
    return NextResponse.json({ success: false, code: 'APP_CLOSED', error: 'TŌPTĒCH ha cerrado.' }, { status: 410 });
  }
  // An OAuth return: Convex Auth exchanges the code first and redirects here again without it.
  if (searchParams.get('code')) return null;
  return NextResponse.redirect(new URL(localePrefix(pathname) || '/', request.url), 307);
}

/** API routes other than Convex Auth's only pass through here to be refused while closed. */
function isPlainApiRoute({ pathname }: URL): boolean {
  return pathname.startsWith('/api/') && pathname.replace(/\/$/, '') !== '/api/auth';
}

export default async function proxy(request: NextRequest, event: NextFetchEvent) {
  const closed = refuseClosedApp(request);
  if (closed) return closed;
  if (isPlainApiRoute(request.nextUrl)) return NextResponse.next();
  // Before any step: Convex Auth's middleware edits the request's cookies it forwards.
  const sessionCookies = snapshotSessionCookies(request);
  const response =
    refuseCrossOriginAuth(request) ??
    (await handleAuthPost(request, event)) ??
    redirectWithoutEmailParams(request) ??
    (await authMiddleware(request, event));
  // Every answer, whichever step gave it, carries the session's page-readable companion.
  return withSessionCookie(sessionCookies, response);
}

// Next.js reads `config` statically, so the locale list is a literal here;
// tests/unit/proxy-matcher.test.ts keeps it equal to src/i18n/locales.ts.
export const config = {
  matcher: ['/', '/(es|en|fr|it)/:path*', '/api/:path*', '/((?!api|_next|.*\\..*).*)'],
};
