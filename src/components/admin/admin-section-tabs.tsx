'use client';

import { useTranslations } from 'next-intl';
import { Link, usePathname } from '@/i18n/navigation';
import { cn } from '@/lib/utils';
import { findActiveAdminTab, getAdminSection, type AdminSectionKey } from './admin-navigation';

interface AdminSectionTabsProps {
  section: AdminSectionKey;
  className?: string;
}

/**
 * The pages of one admin section as underline tabs. Each tab is a real link
 * (its own URL, history and new-tab behaviour), the current one carries
 * `aria-current="page"`, and the row scrolls sideways on narrow phones.
 */
export function AdminSectionTabs({ section, className }: AdminSectionTabsProps): React.ReactNode {
  const t = useTranslations('adminNavigation');
  const pathname = usePathname();
  const tabs = getAdminSection(section).tabs ?? [];
  const activeTab = findActiveAdminTab(pathname, tabs);

  return (
    <nav
      aria-label={t('tabsLabel', { section: t(`sections.${section}`) })}
      className={cn('border-b border-border', className)}
    >
      <ul className="-mb-px flex gap-1 overflow-x-auto [scrollbar-width:none]">
        {tabs.map((tab) => {
          const isActive = tab === activeTab;
          return (
            <li key={tab.href} className="shrink-0">
              <Link
                href={tab.href}
                aria-current={isActive ? 'page' : undefined}
                className={cn(
                  'flex min-h-11 items-center whitespace-nowrap border-b-2 px-3 text-sm transition-colors md:min-h-10',
                  'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring',
                  isActive
                    ? 'border-accent text-foreground'
                    : 'border-transparent text-muted-foreground hover:border-border hover:text-foreground',
                )}
              >
                {t(`tabs.${tab.labelKey}`)}
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}

interface AdminSectionHeaderProps {
  section: AdminSectionKey;
  /** Actions of the open tab, at the end of the title row. */
  actions?: React.ReactNode;
}

/**
 * Header of a grouped admin page: the section title (what the menu says),
 * its actions, then the section tabs.
 */
export function AdminSectionHeader({ section, actions }: AdminSectionHeaderProps): React.ReactNode {
  const t = useTranslations('adminNavigation');
  return (
    <header className="mb-6">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
        <h1 className="font-display text-2xl font-extrabold text-foreground">{t(`sections.${section}`)}</h1>
        {/* The negative margin lets a 44px (36px from md) action sit on the 32px title line, so the title
            and tabs stand at the same height on every grouped page, with or without an action. */}
        {actions && <div className="-my-1.5 flex shrink-0 flex-wrap items-center gap-2 md:-my-0.5">{actions}</div>}
      </div>
      <AdminSectionTabs section={section} />
    </header>
  );
}
