'use client';

import { useState } from 'react';
import { Menu } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { Link } from '@/i18n/navigation';
import { useCurrentUser } from '@/hooks/use-current-user';
import { ProfileAvatar } from '@/components/shared/profile-avatar';
import { BrandMark } from '@/components/shared/brand-mark';
import { Button } from '@/components/ui/button';
import { HeaderActionsSlot } from '@/components/shared/header-actions';
import { MobileSidebarDrawer } from './mobile-sidebar-drawer';
import { TOUR_ANCHOR } from './tour/tour-steps';
import { APP_NAV_TRANSITION, HOME_HREF } from './utils';

export function MobileShellBar() {
  const [drawerOpen, setDrawerOpen] = useState(false);
  const { user } = useCurrentUser();
  const tAria = useTranslations('common.aria');
  const tNav = useTranslations('nav');

  return (
    <>
      <header className="safe-area-top-bar lg:hidden sticky top-0 z-40 select-none bg-card/80 backdrop-blur-sm border-b border-border [view-transition-name:app-top-bar]">
        {/* Three columns keep the logo centred however many actions sit on the right. */}
        <div className="grid grid-cols-[1fr_auto_1fr] items-center h-14 px-4">
          {/* Left: hamburger */}
          <Button
            variant="ghost"
            size="icon-lg"
            onClick={() => setDrawerOpen(true)}
            className="-ml-1 text-muted-foreground"
            aria-label={tAria('openMenu')}
            data-tour={TOUR_ANCHOR.menu}
          >
            <Menu className="size-5" />
          </Button>

          {/* Center: logo */}
          <Link href={HOME_HREF} transitionTypes={APP_NAV_TRANSITION} className="flex min-h-11 items-center gap-2">
            <BrandMark className="size-6" sizes="24px" />
            <span className="font-display font-bold text-sm">TOPTECH</span>
          </Link>

          {/* Right: page actions (assistant) and avatar */}
          <div className="flex items-center justify-self-end">
            <HeaderActionsSlot />
            <Link
              href="/profile"
              transitionTypes={APP_NAV_TRANSITION}
              aria-label={tNav('profile')}
              className="-mr-1.5 flex size-11 items-center justify-center rounded-lg"
            >
              <ProfileAvatar name={user?.name} email={user?.email} image={user?.image} size="sm" />
            </Link>
          </div>
        </div>
      </header>

      <MobileSidebarDrawer open={drawerOpen} onOpenChange={setDrawerOpen} />
    </>
  );
}
