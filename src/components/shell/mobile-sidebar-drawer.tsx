'use client';

import { useTranslations } from 'next-intl';
import { useAuthActions } from '@convex-dev/auth/react';
import { Briefcase, LogOut, Map, type LucideIcon } from 'lucide-react';
import { Sheet, SheetContent, SheetHeader, SheetTitle } from '@/components/ui/sheet';
import { Link, usePathname } from '@/i18n/navigation';
import { cn } from '@/lib/utils';
import { NAV_CATEGORIES } from '@/lib/tool-catalogue';
import { useCurrentUser } from '@/hooks/use-current-user';
import { useEntitlements } from '@/hooks/use-entitlements';
import { ProfileAvatar } from '@/components/shared/profile-avatar';
import { ThemeToggleDesktop } from '@/components/theme/theme-toggle';
import { Button } from '@/components/ui/button';
import { APP_NAV_TRANSITION, isNavActive, getDisplayName, HOME_HREF, isHomeActive } from './utils';
import { SidebarPlanBadge } from './sidebar-plan-badge';
import { NavRemaining, getFeatureRemaining, getFeatureUnit, type QuotaUnit } from './plan-display';
import { NavCompleted } from './nav-completed';
import { useJourneyProgress } from '@/lib/contexts/journey-progress';
import { McpConnectButton } from './mcp-connect';
import { TourButton } from './tour/guided-tour';

interface MobileSidebarDrawerProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

export function MobileSidebarDrawer({ open, onOpenChange }: MobileSidebarDrawerProps) {
  const t = useTranslations('nav');
  const tJourney = useTranslations('dashboard.journey');
  const tTheme = useTranslations('common.theme');
  const pathname = usePathname();
  const { signOut } = useAuthActions();
  const { user } = useCurrentUser();
  const entitlements = useEntitlements();
  const { completedTools } = useJourneyProgress();

  const isActive = (href: string) => isNavActive(pathname, href);
  const displayName = getDisplayName(user?.name, user?.email);

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent side="left" className="w-72 p-0">
        <SheetHeader className="px-4 py-4 border-b border-border">
          <SheetTitle className="font-display font-bold text-lg">TOPTECH</SheetTitle>
        </SheetHeader>

        <nav className="flex-1 select-none p-3 space-y-1 overflow-y-auto overscroll-contain">
          {/* Home and the application tracker, as in the desktop sidebar */}
          <DrawerNavLink
            href={HOME_HREF}
            label={t('links.home')}
            icon={Map}
            active={isHomeActive(pathname)}
            onNavigate={() => onOpenChange(false)}
          />
          <DrawerNavLink
            href="/applications"
            label={t('links.applications')}
            icon={Briefcase}
            active={isActive('/applications')}
            completed={completedTools.includes('firstApplication')}
            onNavigate={() => onOpenChange(false)}
          />

          {/* Tool categories */}
          {NAV_CATEGORIES.map((category) => (
            <div key={category.labelKey}>
              <CategoryLabel>{tJourney(category.labelKey as Parameters<typeof tJourney>[0])}</CategoryLabel>

              {category.tools.map((tool) => (
                <DrawerNavLink
                  key={tool.href}
                  href={tool.href}
                  label={t(tool.labelKey as Parameters<typeof t>[0])}
                  icon={tool.icon}
                  active={isActive(tool.href)}
                  completed={completedTools.includes(tool.id)}
                  onNavigate={() => onOpenChange(false)}
                  remaining={entitlements ? getFeatureRemaining(entitlements, tool.featureKey) : undefined}
                  remainingUnit={getFeatureUnit(tool.featureKey)}
                />
              ))}
            </div>
          ))}
        </nav>

        <div className="p-3 border-t border-border space-y-1 mt-auto">
          <SidebarPlanBadge className="mb-2" />

          <McpConnectButton onOpen={() => onOpenChange(false)} className="h-auto py-2.5 [&_svg]:size-5" />
          <TourButton onStart={() => onOpenChange(false)} className="h-auto py-2.5 [&_svg]:size-5" />

          <div className="flex items-center justify-between px-3 py-2">
            <span className="text-sm font-normal text-muted-foreground">{tTheme('label')}</span>
            <ThemeToggleDesktop />
          </div>

          <Link
            href="/profile"
            transitionTypes={APP_NAV_TRANSITION}
            onClick={() => onOpenChange(false)}
            className="flex items-center gap-3 px-3 py-2.5 rounded-lg text-muted-foreground hover:text-foreground hover:bg-secondary/80 transition-colors"
          >
            <ProfileAvatar name={user?.name} email={user?.email} image={user?.image} size="sm" />
            <span className="text-sm font-normal truncate">{displayName}</span>
          </Link>

          <Button
            variant="ghost"
            onClick={() => void signOut()}
            className="w-full justify-start gap-3 text-muted-foreground hover:text-foreground"
          >
            <LogOut className="size-5" />
            <span className="text-sm font-normal">{t('logout')}</span>
          </Button>
        </div>
      </SheetContent>
    </Sheet>
  );
}

function CategoryLabel({ children }: { children: React.ReactNode }) {
  return (
    <div className="pt-3 pb-1">
      <span className="text-2xs text-muted-foreground px-3 font-bold">{children}</span>
    </div>
  );
}

function DrawerNavLink({
  href,
  label,
  icon: Icon,
  active,
  onNavigate,
  completed = false,
  remaining,
  remainingUnit,
}: {
  href: string;
  label: string;
  icon: LucideIcon;
  active: boolean;
  onNavigate: () => void;
  /** The journey counts this tool as done. */
  completed?: boolean;
  /** Remaining uses for metered tools; omitted for unmetered or unlimited items. */
  remaining?: number | null;
  /** Unit of `remaining`: uses, or minutes for the voice interview. */
  remainingUnit?: QuotaUnit;
}) {
  return (
    <Link
      href={href}
      transitionTypes={APP_NAV_TRANSITION}
      onClick={onNavigate}
      className={cn(
        'flex min-h-11 items-center gap-3 px-3 py-2.5 rounded-lg transition-colors',
        active && 'bg-secondary text-foreground',
        !active && 'text-muted-foreground hover:bg-secondary/80',
      )}
    >
      <Icon className={cn('size-5', active && 'text-accent-link')} />
      <span className="text-sm font-normal">{label}</span>
      {completed && <NavCompleted />}
      {remaining !== undefined && <NavRemaining remaining={remaining} unit={remainingUnit} />}
    </Link>
  );
}
