'use client';

import { useState, useSyncExternalStore } from 'react';
import Image from 'next/image';
import { useTranslations } from 'next-intl';
import { useTheme } from 'next-themes';
import { m, AnimatePresence } from 'framer-motion';
import { ArrowLeft, ChevronLeft, ChevronRight } from 'lucide-react';
import { usePathname } from '@/i18n/navigation';
import { AdminNavItem } from './admin-nav-item';
import { ADMIN_SECTIONS, isAdminSectionActive, type AdminNavBadges } from './admin-navigation';
import { getSidebarCollapsed, setSidebarCollapsed, subscribeSidebarCollapsed } from './sidebar-collapsed';
import { useMounted } from '@/hooks/use-mounted';
import { ThemeToggleDesktop } from '@/components/theme/theme-toggle';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';

interface AdminSidebarProps {
  onLogout: () => void;
  badges: AdminNavBadges;
}

export function AdminSidebar({ onLogout, badges }: AdminSidebarProps) {
  const t = useTranslations('adminNavigation');
  // Locale-aware: /en/admin/users reads as /admin/users, so every locale highlights its page.
  const pathname = usePathname();
  const tTheme = useTranslations('common.theme');
  const [localCollapsed, setLocalCollapsed] = useState(false);
  const mounted = useMounted();
  const { resolvedTheme } = useTheme();

  const externalCollapsed = useSyncExternalStore(subscribeSidebarCollapsed, getSidebarCollapsed, () => false);

  // Use external state when available, local state for immediate UI updates
  const collapsed = mounted ? externalCollapsed : localCollapsed;

  const toggleCollapsed = () => {
    const newValue = !collapsed;
    setLocalCollapsed(newValue);
    setSidebarCollapsed(newValue);
  };

  const logoSrc = mounted && resolvedTheme === 'dark' ? '/images/toptechlogo-dark.webp' : '/images/toptechlogo.webp';

  return (
    <m.aside
      initial={false}
      animate={{ width: collapsed ? 64 : 240 }}
      transition={{ duration: 0.2, ease: [0.25, 0.4, 0.25, 1] }}
      className="hidden md:flex flex-col h-screen bg-card border-r border-border fixed left-0 top-0 z-40"
    >
      {/* Header */}
      <div
        className={cn(
          'flex items-center h-16 px-4 border-b border-border',
          collapsed ? 'justify-center' : 'justify-between',
        )}
      >
        <div className="flex items-center gap-2 overflow-hidden">
          <Image src={logoSrc} alt="Logo" width={28} height={28} className="rounded-full flex-shrink-0" />
          <AnimatePresence mode="wait">
            {!collapsed && (
              <m.div
                initial={{ opacity: 0, width: 0 }}
                animate={{ opacity: 1, width: 'auto' }}
                exit={{ opacity: 0, width: 0 }}
                transition={{ duration: 0.15 }}
                className="flex items-center gap-2 overflow-hidden"
              >
                <span className="font-display font-bold text-sm whitespace-nowrap">TŌPTĒCH</span>
                <span className="text-xs text-muted-foreground">Admin</span>
              </m.div>
            )}
          </AnimatePresence>
        </div>

        {!collapsed && (
          <Button
            variant="ghost"
            size="icon"
            onClick={toggleCollapsed}
            className="p-1.5 h-auto w-auto text-muted-foreground"
            aria-label={t('collapse')}
          >
            <ChevronLeft className="size-4" />
          </Button>
        )}
      </div>

      {/* Expand button when collapsed */}
      {collapsed && (
        <Button
          variant="ghost"
          size="icon"
          onClick={toggleCollapsed}
          className="mx-auto mt-3 p-1.5 h-auto w-auto text-muted-foreground"
          aria-label={t('expand')}
        >
          <ChevronRight className="size-4" />
        </Button>
      )}

      {/* Navigation: six sections; a section stays marked on any of its tabs */}
      <nav aria-label={t('sidebarLabel')} className={cn('flex-1 p-3 space-y-1 overflow-y-auto', collapsed && 'px-2')}>
        {ADMIN_SECTIONS.map((section) => (
          <AdminNavItem
            key={section.key}
            href={section.href}
            label={t(`sections.${section.key}`)}
            icon={section.icon}
            isActive={isAdminSectionActive(pathname, section)}
            badge={badges[section.key]}
            collapsed={collapsed}
          />
        ))}
      </nav>

      {/* Footer: theme (expanded only) and the way back */}
      <div className={cn('p-3 border-t border-border space-y-2', collapsed && 'px-2')}>
        {!collapsed && (
          <div className="flex items-center justify-between px-3">
            <span className="text-xs font-normal text-muted-foreground">{tTheme('label')}</span>
            <ThemeToggleDesktop />
          </div>
        )}
        <Button
          variant="ghost"
          onClick={onLogout}
          className={cn(
            'w-full flex items-center gap-3 justify-start',
            'text-muted-foreground hover:text-foreground',
            collapsed && 'justify-center',
          )}
          title={collapsed ? t('back') : undefined}
        >
          <ArrowLeft className="size-5 flex-shrink-0" />
          {!collapsed && <span className="text-sm font-normal">{t('back')}</span>}
        </Button>
      </div>
    </m.aside>
  );
}
