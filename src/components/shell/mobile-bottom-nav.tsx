'use client';

import { useTranslations } from 'next-intl';
import { Briefcase, LayoutGrid, Map, UserRound, type LucideIcon } from 'lucide-react';
import { Link, usePathname } from '@/i18n/navigation';
import { NAV_TOOLS } from '@/lib/tool-catalogue';
import { useFloatingSlot, useOccupiedFloatingSlots } from '@/components/shared/floating-slots';
import { cn } from '@/lib/utils';
import { APP_NAV_TRANSITION, HOME_HREF, isHomeActive, isNavActive } from './utils';

/** Index of every tool, the target of the "Herramientas" tab. */
const TOOLS_HREF = '/tools';

/**
 * Every signed-in page shows the tab bar, except while a full-screen view
 * (the live voice call, the CV editor) is mounted: those register
 * `useFullScreenView`. A tool's sticky action bar stacks above the bar.
 */
export function useShowsBottomNav(): boolean {
  return !useOccupiedFloatingSlots().fullScreen;
}

const TOOL_HREFS = NAV_TOOLS.map((tool) => tool.href);

function isToolsActive(pathname: string): boolean {
  return [TOOLS_HREF, ...TOOL_HREFS].some((href) => isNavActive(pathname, href));
}

// The selected tab shows the glyph's fill variant (HIG: tab bars use filled symbols to
// mark selection), drawn as a soft tint of the label colour inside the closed shapes.
// fill-opacity rather than fill-current/20: colour-mix needs iOS 16.2+.
// Briefcase's handle is an open path, so only its body (the rect) takes the fill.
const SELECTED_FILL = 'fill-current [fill-opacity:.2]';
const SELECTED_BODY_FILL = '[&>rect]:fill-current [&>rect]:[fill-opacity:.2]';

function Tab({
  href,
  label,
  icon: Icon,
  active,
  selectedFill = SELECTED_FILL,
}: {
  href: string;
  label: string;
  icon: LucideIcon;
  active: boolean;
  selectedFill?: string;
}) {
  return (
    <Link
      href={href}
      transitionTypes={APP_NAV_TRANSITION}
      aria-current={active ? 'page' : undefined}
      className={cn(
        'flex min-h-14 flex-1 flex-col items-center justify-center gap-0.5 text-2xs',
        active ? 'text-accent-link' : 'text-muted-foreground',
      )}
    >
      <Icon
        className={cn('size-6', active && selectedFill)}
        data-selected={active ? 'true' : undefined}
        aria-hidden="true"
      />
      {label}
    </Link>
  );
}

function BottomNavBar({ pathname }: { pathname: string }) {
  const t = useTranslations('shell.bottomNav');
  // The assistant launcher stacks above this bar instead of covering it.
  useFloatingSlot('bottomBar');
  // A tool's sticky action bar sits on top of this bar instead of covering it.
  useFloatingSlot('tabBar');

  return (
    <nav
      aria-label={t('label')}
      className="fixed inset-x-0 bottom-0 z-40 flex select-none border-t border-border bg-card pr-[env(safe-area-inset-right)] pb-[env(safe-area-inset-bottom)] pl-[env(safe-area-inset-left)] [view-transition-name:app-bottom-nav] lg:hidden"
    >
      <Tab href={HOME_HREF} label={t('home')} icon={Map} active={isHomeActive(pathname)} />
      <Tab
        href="/applications"
        label={t('applications')}
        icon={Briefcase}
        active={isNavActive(pathname, '/applications')}
        selectedFill={SELECTED_BODY_FILL}
      />
      <Tab href={TOOLS_HREF} label={t('tools')} icon={LayoutGrid} active={isToolsActive(pathname)} />
      <Tab href="/profile" label={t('profile')} icon={UserRound} active={isNavActive(pathname, '/profile')} />
    </nav>
  );
}

/** Mobile tab bar on every signed-in page except full-screen views: Búsqueda, Candidaturas, Herramientas, Perfil. */
export function MobileBottomNav() {
  const pathname = usePathname();
  const shows = useShowsBottomNav();
  if (!shows) return null;
  return <BottomNavBar pathname={pathname} />;
}
