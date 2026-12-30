'use client';

import { useTranslations } from 'next-intl';
import { ArrowLeft, ExternalLink } from 'lucide-react';
import { Link, usePathname } from '@/i18n/navigation';
import { cn } from '@/lib/utils';
import { Button } from '@/components/ui/button';
import { AdminNavBadge, useAdminNavEntryLabel } from './admin-nav-item';
import { ADMIN_SECTIONS, isAdminSectionActive, type AdminNavBadges, type AdminSection } from './admin-navigation';

// Same tab look as the signed-in app's bar: the selected glyph takes a soft
// tint of the label colour (fill-opacity, since colour-mix needs iOS 16.2+).
const SELECTED_FILL = 'fill-current [fill-opacity:.2]';

interface MobileNavProps {
  badges: AdminNavBadges;
}

/**
 * Admin tab bar for phones: the six sections, each a 44px+ target with its
 * pending count on the glyph. Safe-area insets keep it clear of the home
 * indicator. Settings and the way back live in `MobileTopBar`.
 */
export function MobileNav({ badges }: MobileNavProps) {
  const t = useTranslations('adminNavigation');
  const pathname = usePathname();

  return (
    <nav
      aria-label={t('mobileLabel')}
      className="fixed inset-x-0 bottom-0 z-40 flex select-none border-t border-border bg-card pr-[env(safe-area-inset-right)] pb-[env(safe-area-inset-bottom)] pl-[env(safe-area-inset-left)] md:hidden"
    >
      {ADMIN_SECTIONS.map((section) => (
        <MobileNavTab
          key={section.key}
          section={section}
          label={t(`tabBar.${section.key}`)}
          isActive={isAdminSectionActive(pathname, section)}
          badge={badges[section.key]}
        />
      ))}
    </nav>
  );
}

interface MobileNavTabProps {
  section: AdminSection;
  label: string;
  isActive: boolean;
  badge: number | undefined;
}

function MobileNavTab({ section, label, isActive, badge }: MobileNavTabProps) {
  const accessibleLabel = useAdminNavEntryLabel(label, badge);
  const Icon = section.icon;
  return (
    <Link
      href={section.href}
      aria-label={accessibleLabel}
      aria-current={isActive ? 'page' : undefined}
      className={cn(
        'flex min-h-14 min-w-0 flex-1 flex-col items-center justify-center gap-0.5 px-0.5 text-2xs transition-colors',
        'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring',
        isActive ? 'text-accent-link' : 'text-muted-foreground',
      )}
    >
      <span className="relative flex">
        <Icon className={cn('size-6', isActive && SELECTED_FILL)} aria-hidden="true" />
        <AdminNavBadge count={badge} className="absolute -right-3 -top-2 ring-2 ring-card" />
      </span>
      <span className="max-w-full truncate">{label}</span>
    </Link>
  );
}

interface MobileTopBarProps {
  onLogout: () => void;
}

/** Phone header of the admin: the way back and a link to the site (new tab). */
export function MobileTopBar({ onLogout }: MobileTopBarProps) {
  const t = useTranslations('adminNavigation');

  return (
    <header className="flex items-center justify-between gap-2 border-b border-border bg-card px-2 pt-[env(safe-area-inset-top)] md:hidden">
      <span className="flex items-center">
        <Button variant="ghost" size="icon-lg" onClick={onLogout} aria-label={t('back')}>
          <ArrowLeft className="size-5" aria-hidden="true" />
        </Button>
        {/* A real link, so a long press or a middle click can open the site without leaving the admin. */}
        <Button asChild variant="ghost" size="icon-lg">
          <Link href="/" target="_blank" rel="noopener noreferrer" aria-label={t('goToSite')} title={t('goToSite')}>
            <ExternalLink className="size-5" aria-hidden="true" />
          </Link>
        </Button>
      </span>
      <span className="flex items-center gap-2">
        <span className="font-display text-sm font-bold">TŌPTĒCH</span>
        <span className="text-xs text-muted-foreground">Admin</span>
      </span>
      {/* Keeps the title where it was before the settings gear went away (no settings to edit). */}
      <span aria-hidden="true" className="size-11 shrink-0" />
    </header>
  );
}
