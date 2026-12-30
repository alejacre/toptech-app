'use client';

import { useSyncExternalStore } from 'react';
import Image from 'next/image';
import { useTheme } from 'next-themes';
import { useTranslations } from 'next-intl';
import { useAuthActions } from '@convex-dev/auth/react';
import { m, AnimatePresence } from 'framer-motion';
import { ChevronLeft, ChevronRight, Crown, LogOut, User, Map, Briefcase, type LucideIcon } from 'lucide-react';
import { Link, usePathname } from '@/i18n/navigation';
import { NAV_CATEGORIES } from '@/lib/tool-catalogue';
import { cn } from '@/lib/utils';
import { FEATURE_COLORS, type FeatureKey } from '@/lib/constants/design-tokens';
import { useCurrentUser } from '@/hooks/use-current-user';
import { useEntitlements } from '@/hooks/use-entitlements';
import { useMounted } from '@/hooks/use-mounted';
import { ProfileAvatar } from '@/components/shared/profile-avatar';
import { ThemeMenuItems } from '@/components/theme/theme-toggle';
import { Button } from '@/components/ui/button';
import { APP_NAV_TRANSITION, isNavActive, getDisplayName, HOME_HREF, isHomeActive, sidebarWidth } from './utils';
import { useApplicationCount } from './use-application-count';
import { SidebarPlanBadge } from './sidebar-plan-badge';
import { NavRemaining, getFeatureRemaining, getFeatureUnit, needsUpgrade, type QuotaUnit } from './plan-display';
import { NavCompleted } from './nav-completed';
import { useJourneyProgress } from '@/lib/contexts/journey-progress';
import { McpConnectButton } from './mcp-connect';
import { TourButton } from './tour/guided-tour';
import { TOUR_ANCHOR } from './tour/tour-steps';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';

const STORAGE_KEY = 'app-sidebar-collapsed';
const EVENT_NAME = 'app-sidebar-toggle';

function getSidebarCollapsed(): boolean {
  if (typeof window === 'undefined') return false;
  const saved = localStorage.getItem(STORAGE_KEY);
  return saved ? JSON.parse(saved) : false;
}

function subscribeSidebarCollapsed(callback: () => void) {
  window.addEventListener('storage', callback);
  window.addEventListener(EVENT_NAME, callback);
  return () => {
    window.removeEventListener('storage', callback);
    window.removeEventListener(EVENT_NAME, callback);
  };
}

const getServerSidebarCollapsed = () => false;

export function useSidebarCollapsed() {
  const mounted = useMounted();
  const collapsed = useSyncExternalStore(subscribeSidebarCollapsed, getSidebarCollapsed, getServerSidebarCollapsed);
  return mounted && collapsed;
}

export function AppSidebar() {
  const t = useTranslations('nav');
  const tShell = useTranslations('shell.sidebar');
  const tJourney = useTranslations('dashboard.journey');
  const tPlan = useTranslations('shell.plan');
  const tTheme = useTranslations('common.theme');
  const pathname = usePathname();
  const { signOut } = useAuthActions();
  const { user } = useCurrentUser();
  const entitlements = useEntitlements();
  const showUpgrade = entitlements ? needsUpgrade(entitlements) : false;
  const { resolvedTheme } = useTheme();
  const { completedTools } = useJourneyProgress();

  const mounted = useMounted();
  const collapsed = useSidebarCollapsed();

  const toggleCollapsed = () => {
    const newValue = !collapsed;
    localStorage.setItem(STORAGE_KEY, JSON.stringify(newValue));
    window.dispatchEvent(new CustomEvent(EVENT_NAME, { detail: newValue }));
  };

  const logoSrc = mounted && resolvedTheme === 'dark' ? '/images/toptechlogo-dark.webp' : '/images/toptechlogo.webp';

  const isActive = (href: string) => isNavActive(pathname, href);
  const applicationCount = useApplicationCount();
  const displayName = getDisplayName(user?.name, user?.email);

  return (
    <m.aside
      initial={false}
      animate={{ width: sidebarWidth(collapsed) }}
      transition={{ duration: 0.2, ease: [0.25, 0.4, 0.25, 1] }}
      className="hidden lg:flex flex-col h-screen select-none bg-card border-r border-border fixed left-0 top-0 z-40 pt-[env(safe-area-inset-top)] pb-[env(safe-area-inset-bottom)]"
    >
      {/* Header */}
      <div
        className={cn(
          'flex items-center h-16 px-4 border-b border-border',
          collapsed ? 'justify-center' : 'justify-between',
        )}
      >
        <Link href={HOME_HREF} transitionTypes={APP_NAV_TRANSITION} className="flex items-center gap-2 overflow-hidden">
          <Image src={logoSrc} alt="Logo" width={28} height={28} className="rounded-full flex-shrink-0" />
          <AnimatePresence mode="wait">
            {!collapsed && (
              <m.span
                initial={{ opacity: 0, width: 0 }}
                animate={{ opacity: 1, width: 'auto' }}
                exit={{ opacity: 0, width: 0 }}
                transition={{ duration: 0.15 }}
                className="font-display font-bold text-sm whitespace-nowrap overflow-hidden"
              >
                TOPTECH
              </m.span>
            )}
          </AnimatePresence>
        </Link>

        {!collapsed && (
          <Button
            variant="ghost"
            size="icon-sm"
            onClick={toggleCollapsed}
            className="text-muted-foreground"
            aria-label={tShell('collapse')}
          >
            <ChevronLeft className="size-4" />
          </Button>
        )}
      </div>

      {/* Expand button when collapsed */}
      {collapsed && (
        <Button
          variant="ghost"
          size="icon-sm"
          onClick={toggleCollapsed}
          className="mx-auto mt-3 text-muted-foreground"
          aria-label={tShell('expand')}
        >
          <ChevronRight className="size-4" />
        </Button>
      )}

      {/* Navigation. data-tour marks what the guided tour highlights. */}
      <nav className={cn('flex-1 p-3 space-y-1 overflow-y-auto', collapsed && 'px-2')}>
        {/* Home and the application tracker sit above the tool groups. */}
        <div data-tour={TOUR_ANCHOR.roadmap}>
          <SidebarNavItem
            href={HOME_HREF}
            label={t('links.home')}
            icon={Map}
            isActive={isHomeActive(pathname)}
            collapsed={collapsed}
          />
        </div>
        <div data-tour={TOUR_ANCHOR.applications}>
          <SidebarNavItem
            href="/applications"
            label={t('links.applications')}
            icon={Briefcase}
            completed={completedTools.includes('firstApplication')}
            isActive={isActive('/applications')}
            collapsed={collapsed}
            count={applicationCount}
            countLabel={applicationCount ? t('links.applicationsOpen', { count: applicationCount }) : undefined}
          />
        </div>

        {/* Tool groups, in the same phases as the journey */}
        {NAV_CATEGORIES.map((category) => (
          <div key={category.labelKey} data-tour={category.tourAnchor}>
            <div className="pt-3 pb-1">
              {!collapsed && (
                <span className="text-2xs text-muted-foreground px-3 font-bold">
                  {tJourney(category.labelKey as Parameters<typeof tJourney>[0])}
                </span>
              )}
              {collapsed && <div className="mx-auto w-5 border-t border-border" />}
            </div>

            {category.tools.map((tool) => (
              <div key={tool.href} data-tour={tool.tourAnchor}>
                <SidebarNavItem
                  href={tool.href}
                  label={t(tool.labelKey as Parameters<typeof t>[0])}
                  icon={tool.icon}
                  isActive={isActive(tool.href)}
                  completed={completedTools.includes(tool.id)}
                  collapsed={collapsed}
                  featureKey={tool.featureKey}
                  remaining={entitlements ? getFeatureRemaining(entitlements, tool.featureKey) : undefined}
                  remainingUnit={getFeatureUnit(tool.featureKey)}
                />
              </div>
            ))}
          </div>
        ))}
      </nav>

      {/* Footer: MCP guide, tour replay, plan badge + user avatar with dropdown */}
      <div data-tour={TOUR_ANCHOR.account} className={cn('p-3 border-t border-border space-y-2', collapsed && 'px-2')}>
        <div data-tour={TOUR_ANCHOR.mcp}>
          <McpConnectButton collapsed={collapsed} />
        </div>
        <TourButton collapsed={collapsed} />
        <SidebarPlanBadge collapsed={collapsed} />
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button
              variant="ghost"
              className={cn(
                'h-auto w-full gap-3 text-muted-foreground hover:text-foreground',
                collapsed && 'justify-center',
              )}
            >
              <ProfileAvatar name={user?.name} email={user?.email} image={user?.image} size="sm" />
              {!collapsed && <span className="text-sm font-normal truncate">{displayName}</span>}
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent side="top" align={collapsed ? 'center' : 'start'} className="w-52">
            <DropdownMenuLabel className="font-normal text-xs text-muted-foreground">{user?.email}</DropdownMenuLabel>
            <DropdownMenuSeparator />
            <DropdownMenuItem asChild className="gap-2 cursor-pointer">
              <Link href="/profile" transitionTypes={APP_NAV_TRANSITION}>
                <User className="size-4" />
                {t('profile')}
              </Link>
            </DropdownMenuItem>
            {showUpgrade && (
              <DropdownMenuItem asChild className="gap-2 cursor-pointer text-accent-link focus:text-accent-link">
                <Link href="/pricing">
                  <Crown className="size-4" />
                  {tPlan('upgrade')}
                </Link>
              </DropdownMenuItem>
            )}
            <DropdownMenuSeparator />
            <DropdownMenuLabel className="font-normal text-xs text-muted-foreground">
              {tTheme('label')}
            </DropdownMenuLabel>
            <ThemeMenuItems />
            <DropdownMenuSeparator />
            <DropdownMenuItem onClick={() => void signOut()} className="gap-2 cursor-pointer">
              <LogOut className="size-4" />
              {t('logout')}
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
    </m.aside>
  );
}

function SidebarNavItem({
  href,
  label,
  icon: Icon,
  isActive,
  collapsed,
  featureKey,
  completed = false,
  remaining,
  remainingUnit,
  count,
  countLabel,
}: {
  href: string;
  label: string;
  icon: LucideIcon;
  isActive: boolean;
  collapsed: boolean;
  /** A tool row's design key: an active tool takes its subtle colour; other rows stay neutral. */
  featureKey?: FeatureKey;
  /** The journey counts this tool as done. */
  completed?: boolean;
  /** Remaining uses for metered tools; omitted for unmetered or unlimited items. */
  remaining?: number | null;
  /** Unit of `remaining`: uses, or minutes for the voice interview. */
  remainingUnit?: QuotaUnit;
  /** Neutral item count, such as open applications. */
  count?: number;
  /** What `count` counts ("10 activas"), as tooltip and for screen readers. */
  countLabel?: string;
}) {
  return (
    <Link
      href={href}
      transitionTypes={APP_NAV_TRANSITION}
      className={cn(
        'relative flex items-center gap-3 px-3 py-2.5 rounded-lg transition-colors',
        'hover:bg-secondary/80',
        isActive && cn(featureKey ? FEATURE_COLORS[featureKey].bgSubtle : 'bg-secondary', 'text-foreground'),
        !isActive && 'text-muted-foreground',
        collapsed && 'justify-center px-2',
      )}
      title={collapsed ? label : undefined}
    >
      <Icon className={cn('size-5 flex-shrink-0', isActive && 'text-accent-link')} />

      <span className={collapsed ? 'sr-only' : 'text-sm font-normal truncate'}>{label}</span>
      {completed && <NavCompleted className={cn(collapsed && 'absolute right-0.5 top-0.5')} />}
      {!collapsed && remaining !== undefined && <NavRemaining remaining={remaining} unit={remainingUnit} />}
      {!collapsed && count !== undefined && count > 0 && (
        <span title={countLabel} className="ml-auto text-2xs text-muted-foreground tabular-nums">
          <span aria-hidden={countLabel ? true : undefined}>{count}</span>
          {countLabel && <span className="sr-only">{countLabel}</span>}
        </span>
      )}
    </Link>
  );
}
