'use client';

import { useSyncExternalStore, useEffect } from 'react';
// The served path (locale prefix included) is the login's return target, so it comes from Next, not next-intl.
// eslint-disable-next-line @typescript-eslint/no-restricted-imports
import { usePathname } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { useCurrentUser } from '@/hooks/use-current-user';
import { useRouter } from '@/i18n/navigation';
import { getAuthNavigationHref } from '@/lib/auth/redirect';
import { AdminSidebar } from './admin-sidebar';
import { AdminListSkeleton } from './admin-list-skeleton';
import { MobileNav, MobileTopBar } from './mobile-nav-variants';
import { useAdminNavBadges } from './use-admin-nav-badges';
import { cn } from '@/lib/utils';
import { getSidebarCollapsed, subscribeSidebarCollapsed } from './sidebar-collapsed';
import { MAIN_CONTENT_ID, SkipToContent } from '@/components/shared/skip-to-content';

interface AdminLayoutProps {
  children: React.ReactNode;
}

export function AdminLayout({ children }: AdminLayoutProps) {
  const t = useTranslations('admin.layout');
  const { push, replace } = useRouter();
  const pathname = usePathname();
  const { isLoading, isAuthenticated, user } = useCurrentUser();

  const sidebarCollapsed = useSyncExternalStore(subscribeSidebarCollapsed, getSidebarCollapsed, () => false);

  const isLoginPage = pathname.endsWith('/admin/login');
  const badges = useAdminNavBadges(!isLoginPage && !isLoading && user?.isAdmin === true);

  useEffect(() => {
    if (isLoginPage || isLoading) return;

    if (!isAuthenticated) {
      replace(getAuthNavigationHref('/auth/login', { redirect: pathname, fromAdmin: true }));
    } else if (!user?.isAdmin) {
      replace('/');
    }
  }, [isLoading, isAuthenticated, user, replace, isLoginPage, pathname]);

  function handleExit(): void {
    push('/');
  }

  // Show nothing for login page (it has its own layout)
  if (isLoginPage) {
    return <>{children}</>;
  }

  const ready = !isLoading && isAuthenticated && user?.isAdmin === true;

  return (
    <div className="min-h-screen bg-background">
      <SkipToContent />

      {/* Desktop Sidebar */}
      <AdminSidebar onLogout={handleExit} badges={badges} />

      <main
        id={MAIN_CONTENT_ID}
        tabIndex={-1}
        className={cn(
          'min-h-screen transition-all duration-200 outline-none',
          'md:ml-[240px]',
          sidebarCollapsed && 'md:ml-16',
          // Clears the fixed tab bar (56px plus its border) and the home indicator.
          'pb-[calc(4.5rem+env(safe-area-inset-bottom))] md:pb-0',
        )}
      >
        <MobileTopBar onLogout={handleExit} />
        {/* Starts next to the sidebar with one gutter, instead of centring and leaving a gap on wide screens. */}
        <div className="w-full max-w-5xl px-4 py-6 md:px-8 md:py-8">
          {/* The same placeholder the lists use, so the page fills in once. */}
          {ready ? (
            children
          ) : (
            <div className="space-y-6">
              <div
                aria-hidden="true"
                className="h-8 w-40 animate-pulse rounded-md bg-muted motion-reduce:animate-none"
              />
              <AdminListSkeleton label={t('loading')} />
            </div>
          )}
        </div>
      </main>

      {/* Mobile Navigation - Bottom Tab Bar */}
      <MobileNav badges={badges} />
    </div>
  );
}
