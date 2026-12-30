'use client';

import { useTranslations } from 'next-intl';
import { LucideIcon } from 'lucide-react';
import { Link } from '@/i18n/navigation';
import { cn } from '@/lib/utils';
import { ADMIN_BADGE_MAX, formatAdminBadge } from './admin-navigation';

interface AdminNavBadgeProps {
  count: number | undefined;
  className?: string;
}

/**
 * Neutral count of pending work on a menu entry, hidden at 0: a fact to scan,
 * not an alarm, so it never competes with the accent of the open entry.
 * Decorative: pair it with `useAdminNavEntryLabel`.
 */
export function AdminNavBadge({ count, className }: AdminNavBadgeProps): React.ReactNode {
  const text = formatAdminBadge(count);
  if (!text) return null;
  return (
    <span
      aria-hidden="true"
      className={cn(
        'inline-flex h-5 min-w-5 items-center justify-center rounded-full bg-muted px-1.5 text-2xs leading-none tabular-nums text-foreground',
        className,
      )}
    >
      {text}
    </span>
  );
}

/**
 * What screen readers hear for an entry with pending work, e.g. "Leads, 3
 * pendientes"; the label alone at 0. The pill itself is hidden from them.
 */
export function useAdminNavEntryLabel(label: string, count: number | undefined): string | undefined {
  const t = useTranslations('adminNavigation');
  if (!formatAdminBadge(count) || count === undefined) return undefined;
  return `${label}, ${count > ADMIN_BADGE_MAX ? t('pendingMany') : t('pending', { count })}`;
}

interface AdminNavItemProps {
  href: string;
  label: string;
  icon: LucideIcon;
  isActive: boolean;
  badge?: number;
  collapsed?: boolean;
}

export function AdminNavItem({ href, label, icon: Icon, isActive, badge, collapsed }: AdminNavItemProps) {
  const accessibleLabel = useAdminNavEntryLabel(label, badge);
  return (
    <Link
      href={href}
      aria-label={accessibleLabel}
      aria-current={isActive ? 'page' : undefined}
      className={cn(
        'flex items-center gap-3 px-3 py-2.5 rounded-lg transition-colors',
        'hover:bg-secondary/80',
        isActive && 'bg-secondary text-foreground',
        !isActive && 'text-muted-foreground',
        collapsed && 'justify-center px-2',
      )}
      title={collapsed ? label : undefined}
    >
      <span className="relative flex shrink-0">
        <Icon className={cn('size-5', isActive && 'text-accent-link')} aria-hidden="true" />
        {collapsed && <AdminNavBadge count={badge} className="absolute -right-2.5 -top-2.5 ring-2 ring-background" />}
      </span>

      {collapsed ? (
        <span className="sr-only">{label}</span>
      ) : (
        <>
          <span className="flex-1 truncate text-sm font-normal">{label}</span>
          <AdminNavBadge count={badge} />
        </>
      )}
    </Link>
  );
}
