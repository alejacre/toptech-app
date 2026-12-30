/** Whether `href` is the current page or one of its children; `pathname` is locale-free (`@/i18n/navigation`). */
export function isNavActive(pathname: string, href: string): boolean {
  return pathname === href || pathname.startsWith(href + '/');
}

/** Desktop sidebar width in px; the main column's left margin follows it. */
export function sidebarWidth(collapsed: boolean): number {
  return collapsed ? 64 : 240;
}

export { getDisplayName } from '@/lib/display-name';

/**
 * Transition type for links in the app chrome (sidebar, tab bar, menu):
 * pages in `(app)/template.tsx` fade between routes only for these, so browser
 * back/forward (which Safari already animates) and in-page links stay instant.
 */
export const APP_NAV_TYPE = 'app-nav';
export const APP_NAV_TRANSITION = [APP_NAV_TYPE];

/** Signed-in home: the journey landing every shell link and logo points to. */
export const HOME_HREF = '/job-search';

/** The home entry stays active on its legacy alias too. */
export function isHomeActive(pathname: string): boolean {
  return isNavActive(pathname, HOME_HREF) || isNavActive(pathname, '/roadmap') || isNavActive(pathname, '/dashboard');
}
