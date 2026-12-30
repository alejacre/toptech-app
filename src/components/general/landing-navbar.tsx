'use client';

import { useEffect } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import { useAuthActions } from '@convex-dev/auth/react';
import { ArrowRight, ChevronDown, FolderOpen, LayoutDashboard, LogOut, User } from 'lucide-react';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { useMobileMenu } from '@/lib/mobile-menu-context';
import { useCurrentUser } from '@/hooks/use-current-user';
import { useGuestFirstAuth } from '@/hooks/use-guest-first-auth';
import { SessionPendingGuard } from '@/components/session/session-pending-guard';
import { Link, usePathname, useRouter } from '@/i18n/navigation';
import { localizedPath, resolveLocale } from '@/i18n/locales';
import { NAV_TOOLS } from '@/lib/tool-catalogue';
import { getDisplayName } from '@/lib/display-name';
import { isAppClosed } from '@/lib/app-closed/flag';
import { getAuthNavigationHref } from '@/lib/auth/redirect';
import { cn } from '@/lib/utils';
import { ProfileAvatar } from '@/components/shared/profile-avatar';
import { BrandMark } from '@/components/shared/brand-mark';
import { usePostHogCapture } from '@/hooks/use-posthog-capture';
import { LANDING_VERSION } from '@/components/landing/shared/constants';
import { LocaleSwitcher } from '@/components/shared/locale-switcher';
import MotionNav from './motion-nav';
import MenuToggle from './menu-toggle';
import MobileMenu from './mobile-menu';

/** Ghost nav buttons: teal text on hover uses the AA link tone. */
const NAV_LINK_CLASS = 'text-foreground hover:text-accent-link';

/** The dropdown's tools; Recursos has a button of its own next to it. */
const DROPDOWN_TOOLS = NAV_TOOLS.filter((tool) => tool.id !== 'resources');

function ToolsDropdown(): React.ReactElement {
  const t = useTranslations('nav');

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="ghost" className={cn('gap-1.5', NAV_LINK_CLASS)}>
          {t('links.tools')}
          <ChevronDown className="size-3.5" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="center" className="w-52">
        {DROPDOWN_TOOLS.map((tool) => (
          <DropdownMenuItem key={tool.href} asChild className="gap-2 cursor-pointer">
            <Link href={tool.href} className="flex items-center gap-2">
              <tool.icon className="size-4" />
              {t(tool.labelKey as Parameters<typeof t>[0])}
            </Link>
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

interface MobileLink {
  href: string;
  label: string;
}

/**
 * The guest navigation on every public page: the landing's sections and its
 * one signup CTA, so a visitor sees the same menu wherever they land. On the
 * landing the links scroll in place; elsewhere they lead back to it (pricing
 * has its own page).
 */
const GUEST_SECTIONS: readonly { id?: string; labelKey: string; away: string }[] = [
  // Every tool, so a guest who lands on one tool from search can find the others.
  { labelKey: 'tools', away: '/tools' },
  { id: 'how-it-works', labelKey: 'howItWorks', away: '/#how-it-works' },
  { id: 'pricing', labelKey: 'pricing', away: '/pricing' },
  // A page of its own, so guests on any public or tool page can still reach it.
  { labelKey: 'resources', away: '/resources' },
  { id: 'faq', labelKey: 'faq', away: '/#faq' },
];

const MOBILE_MENU_ID = 'mobile-menu';

/** Holds the nav's place while a session is confirmed: neither the guest CTA nor an empty user menu. */
function NavPlaceholder({ className }: { className: string }): React.ReactElement {
  return <div aria-hidden="true" data-testid="nav-placeholder" className={cn('h-11', className)} />;
}

interface LandingNavbarProps {
  /** On the landing itself: section links scroll in place and the CTA reports the landing version. */
  onLanding?: boolean;
}

export default function LandingNavbar({ onLanding = false }: LandingNavbarProps): React.ReactElement {
  const t = useTranslations('nav');
  const tHero = useTranslations('landing.hero');
  const { captureCta } = usePostHogCapture();
  // Every public page repeats the landing's single signup label.
  const ctaLabel = tHero('cta');
  const toolsClosed = isAppClosed();
  const guestSections = (toolsClosed ? [] : GUEST_SECTIONS).map(({ id, labelKey, away }) => ({
    href: onLanding && id ? `#${id}` : away,
    label: t(`links.${labelKey}`),
  }));
  const { isOpen, setIsOpen } = useMobileMenu();
  const { isSessionPending, isLoading: isConfirmingSession } = useGuestFirstAuth();
  const { isAuthenticated: hasConfirmedSession, isLoading: isLoadingUser, user } = useCurrentUser();
  // A browser with a session waits for Convex and its user before showing either nav,
  // so a signed-in visitor never sees the sign-up CTA (nor a menu without a name).
  const isSessionLoading = isConfirmingSession || (hasConfirmedSession && isLoadingUser);
  const isAuthenticated = hasConfirmedSession && !isSessionLoading;
  const { signOut } = useAuthActions();

  const { push } = useRouter();
  const isAdmin = user?.isAdmin === true;
  function handleLogoClick(e: React.MouseEvent): void {
    // Triple-click on the logo opens the admin login; single taps navigate normally.
    if (e.detail === 3) {
      e.preventDefault();
      push('/admin/login');
    }
  }

  const displayName = getDisplayName(user?.name, user?.email);

  // "Entrar" brings the guest back to the page they were on (never to the landing).
  const pathname = usePathname();
  const locale = useLocale();
  // Tools closed: an account is only for exporting or deleting its data.
  const returnPath = toolsClosed ? '/profile/account' : pathname;
  const loginRedirect = returnPath && returnPath !== '/' ? localizedPath(resolveLocale(locale), returnPath) : undefined;
  const loginHref = getAuthNavigationHref('/auth/login', { redirect: loginRedirect });

  function buildMobileLinks(): MobileLink[] {
    if (isAuthenticated) {
      return [
        ...(toolsClosed
          ? []
          : [
              { href: '/job-search', label: t('links.home') },
              ...NAV_TOOLS.map((tool) => ({ href: tool.href, label: t(tool.labelKey as Parameters<typeof t>[0]) })),
            ]),
        ...(isAdmin ? [{ href: '/admin', label: t('links.adminPanel') }] : []),
      ];
    }

    return guestSections;
  }

  const mobileLinks = buildMobileLinks();

  useEffect(() => {
    document.body.style.overflow = isOpen ? 'hidden' : '';
    return () => {
      document.body.style.overflow = '';
    };
  }, [isOpen]);

  return (
    <>
      <MotionNav>
        <nav className="h-16 flex items-center justify-between">
          {/* Logo */}
          <Link href="/" className="flex items-center gap-2" onClick={handleLogoClick}>
            <BrandMark className="size-8" sizes="32px" priority />
            <span className="font-display font-bold text-lg">TŌPTĒCH</span>
          </Link>

          {/* Desktop center nav */}
          <div className="hidden lg:flex items-center gap-1">
            {isSessionLoading ? (
              <NavPlaceholder className="w-[28rem]" />
            ) : toolsClosed ? null : isAuthenticated ? (
              <>
                {/* Roadmap */}
                <Button asChild variant="ghost" className={cn('gap-1.5', NAV_LINK_CLASS)}>
                  <Link href="/job-search">
                    <LayoutDashboard className="size-4" />
                    {t('links.home')}
                  </Link>
                </Button>

                {/* Herramientas dropdown */}
                <ToolsDropdown />

                {/* Recursos */}
                <Button asChild variant="ghost" className={cn('gap-1.5', NAV_LINK_CLASS)}>
                  <Link href="/resources">
                    <FolderOpen className="size-4" />
                    {t('links.resources')}
                  </Link>
                </Button>
              </>
            ) : (
              <SessionPendingGuard pending={isSessionPending} placeholder={<NavPlaceholder className="w-[28rem]" />}>
                {guestSections.map(({ href, label }) => (
                  <Button key={href} asChild variant="ghost" className={cn('min-h-11', NAV_LINK_CLASS)}>
                    {href.startsWith('#') ? <a href={href}>{label}</a> : <Link href={href}>{label}</Link>}
                  </Button>
                ))}
              </SessionPendingGuard>
            )}
          </div>

          {/* Desktop right: CTA / user dropdown */}
          <div className="hidden lg:flex items-center gap-3">
            {isSessionLoading ? (
              <NavPlaceholder className="w-64" />
            ) : isAuthenticated ? (
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button variant="ghost" className="gap-2">
                    <ProfileAvatar name={user?.name} email={user?.email} image={user?.image} size="sm" />
                    {displayName}
                    <ChevronDown className="size-3.5" />
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end">
                  <DropdownMenuLabel className="font-normal text-xs text-muted-foreground">
                    {user?.email}
                  </DropdownMenuLabel>
                  <DropdownMenuSeparator />
                  <DropdownMenuItem asChild className="gap-2 cursor-pointer">
                    <Link href="/profile">
                      <User className="size-4" />
                      {t('profile')}
                    </Link>
                  </DropdownMenuItem>
                  {isAdmin && (
                    <DropdownMenuItem asChild className="gap-2 cursor-pointer">
                      <Link href="/admin">
                        <LayoutDashboard className="size-4" />
                        {t('links.adminPanel')}
                      </Link>
                    </DropdownMenuItem>
                  )}
                  <DropdownMenuSeparator />
                  <DropdownMenuItem onClick={() => void signOut()} className="gap-2 cursor-pointer">
                    <LogOut className="size-4" />
                    {t('logout')}
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            ) : (
              <SessionPendingGuard pending={isSessionPending} placeholder={<NavPlaceholder className="w-64" />}>
                <LocaleSwitcher />
                <Button asChild variant="ghost" className={cn('min-h-11', NAV_LINK_CLASS)}>
                  <Link href={loginHref}>{t('login')}</Link>
                </Button>
                {/* Outline, so the page's own hero CTA stays the one filled button. */}
                {!toolsClosed && (
                  <Button asChild variant="outline" className="min-h-11 gap-2">
                    <Link
                      href="/auth/signup"
                      onClick={() =>
                        captureCta(
                          'navbar',
                          onLanding ? { cta_text: ctaLabel, landing_version: LANDING_VERSION } : { cta_text: ctaLabel },
                        )
                      }
                    >
                      {ctaLabel}
                      <ArrowRight aria-hidden="true" className="size-4" />
                    </Link>
                  </Button>
                )}
              </SessionPendingGuard>
            )}
          </div>

          <div className="lg:hidden">
            <MenuToggle isOpen={isOpen} toggle={() => setIsOpen(!isOpen)} controls={MOBILE_MENU_ID} />
          </div>
        </nav>
      </MotionNav>

      <MobileMenu
        id={MOBILE_MENU_ID}
        loginHref={loginHref}
        ctaLabel={ctaLabel}
        isOpen={isOpen}
        onClose={() => setIsOpen(false)}
        links={mobileLinks}
        isAuthenticated={isAuthenticated}
        isSessionLoading={isSessionLoading || isSessionPending}
        userName={displayName}
        onLogout={() => void signOut()}
      />
    </>
  );
}
