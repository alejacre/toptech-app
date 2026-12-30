import { Bug, ClipboardCheck, FileText, LayoutDashboard, Users, type LucideIcon } from 'lucide-react';

export type AdminSectionKey = 'dashboard' | 'leads' | 'users' | 'content' | 'reports';

type AdminTabKey =
  | 'diagnostic'
  | 'enterprise'
  | 'users'
  | 'organizations'
  | 'licenses'
  | 'newsletter'
  | 'resources'
  | 'testimonials'
  | 'feedback'
  | 'errors';

export interface AdminSectionTab {
  href: string;
  labelKey: AdminTabKey;
}

export interface AdminSection {
  key: AdminSectionKey;
  /** Where the menu entry links: the first tab, or the only page. */
  href: string;
  icon: LucideIcon;
  /** Pages shown as tabs under the section title; absent for one-page sections. */
  tabs?: readonly AdminSectionTab[];
}

/** Pending work per section, as `admin.navBadges` returns it. */
export type AdminNavBadges = Partial<Record<AdminSectionKey, number>>;

/**
 * The admin menu: five sections. Related pages are tabs inside one section,
 * so every existing URL keeps working and the menu stays short.
 */
export const ADMIN_SECTIONS: readonly AdminSection[] = [
  { key: 'dashboard', href: '/admin', icon: LayoutDashboard },
  {
    key: 'leads',
    href: '/admin/leads',
    icon: ClipboardCheck,
    tabs: [
      { href: '/admin/leads', labelKey: 'diagnostic' },
      { href: '/admin/enterprise', labelKey: 'enterprise' },
    ],
  },
  {
    key: 'users',
    href: '/admin/users',
    icon: Users,
    tabs: [
      { href: '/admin/users', labelKey: 'users' },
      { href: '/admin/organizations', labelKey: 'organizations' },
      { href: '/admin/licenses', labelKey: 'licenses' },
    ],
  },
  {
    key: 'content',
    href: '/admin/newsletter',
    icon: FileText,
    tabs: [
      { href: '/admin/newsletter', labelKey: 'newsletter' },
      { href: '/admin/resources', labelKey: 'resources' },
      { href: '/admin/staff', labelKey: 'testimonials' },
    ],
  },
  {
    key: 'reports',
    href: '/admin/reports',
    icon: Bug,
    tabs: [
      { href: '/admin/reports', labelKey: 'feedback' },
      { href: '/admin/reports/errors', labelKey: 'errors' },
    ],
  },
];

/** Whether `pathname` is `href` or a page under it; `/admin` itself matches only exactly. */
export function isAdminPathActive(pathname: string, href: string): boolean {
  if (href === '/admin') return pathname === '/admin';
  return pathname === href || pathname.startsWith(`${href}/`);
}

export function isAdminSectionActive(pathname: string, section: AdminSection): boolean {
  return (section.tabs ?? [section]).some((page) => isAdminPathActive(pathname, page.href));
}

export function findActiveAdminSection(pathname: string): AdminSection | undefined {
  return ADMIN_SECTIONS.find((section) => isAdminSectionActive(pathname, section));
}

/**
 * The tab `pathname` is on. When one tab's path holds another's (`/admin/reports`
 * and `/admin/reports/errors`), the longest match wins so only one tab is current.
 */
export function findActiveAdminTab(pathname: string, tabs: readonly AdminSectionTab[]): AdminSectionTab | undefined {
  return tabs
    .filter((tab) => isAdminPathActive(pathname, tab.href))
    .reduce<AdminSectionTab | undefined>(
      (best, tab) => (!best || tab.href.length > best.href.length ? tab : best),
      undefined,
    );
}

export function getAdminSection(key: AdminSectionKey): AdminSection {
  return ADMIN_SECTIONS.find((section) => section.key === key)!;
}

/** Above this the badge reads "99+"; the server stops counting one past it. */
export const ADMIN_BADGE_MAX = 99;

/** The text of a pending badge, or null when there is nothing to show. */
export function formatAdminBadge(count: number | undefined): string | null {
  if (!count || count <= 0) return null;
  return count > ADMIN_BADGE_MAX ? `${ADMIN_BADGE_MAX}+` : String(count);
}
