'use client';

import { isAppClosed } from '@/lib/app-closed/flag';
import { cn } from '@/lib/utils';
import { JourneyProgressProvider } from '@/lib/contexts/journey-progress';
import { AppSidebar, useSidebarCollapsed } from './app-sidebar';
import { MobileShellBar } from './mobile-shell-bar';
import { MobileJourneyStrip } from './mobile-journey-strip';
import { MobileBottomNav, useShowsBottomNav } from './mobile-bottom-nav';
import { isHomeActive, sidebarWidth } from './utils';
import { usePathname } from '@/i18n/navigation';
import { McpConnectSheet } from './mcp-connect';
import { GuidedTour } from './tour/guided-tour';
import PageLayout from '@/components/general/page-layout';
import { SignedInShellSkeleton } from './signed-in-shell-skeleton';
import { MAIN_CONTENT_ID, SkipToContent } from '@/components/shared/skip-to-content';
import { AssistantLauncher } from '@/components/assistant/assistant-launcher';
import { useGuestFirstAuth } from '@/hooks/use-guest-first-auth';
import { contentBottomPadding, useOccupiedFloatingSlots } from '@/components/shared/floating-slots';

function AuthenticatedContent({ children }: { children: React.ReactNode }) {
  const collapsed = useSidebarCollapsed();
  const pathname = usePathname();
  // The home has its own next-step card, so the mobile phase strip would repeat it.
  const onHome = isHomeActive(pathname);
  const withBottomNav = useShowsBottomNav();
  const { launcher } = useOccupiedFloatingSlots();

  return (
    <div className="min-h-screen bg-background">
      <SkipToContent />

      {/* Desktop sidebar */}
      <AppSidebar />

      {/* Mobile top bar */}
      <MobileShellBar />
      {!onHome && <MobileJourneyStrip />}

      {/* Main content area */}
      <main
        id={MAIN_CONTENT_ID}
        tabIndex={-1}
        style={{ '--app-sidebar-w': `${sidebarWidth(collapsed)}px` } as React.CSSProperties}
        className="min-h-screen transition-all duration-200 outline-none lg:ml-[var(--app-sidebar-w)]"
      >
        {/* Page content; room for the mobile tab bar and the assistant launcher where they show */}
        <div className={cn('flex-1', contentBottomPadding({ launcher, bottomNav: withBottomNav }))}>{children}</div>
      </main>
      <MobileBottomNav />

      <GuidedTour />
      <McpConnectSheet />
      <AssistantLauncher />
    </div>
  );
}

/**
 * A guest sees the public frame: navbar, the page, and the public footer
 * (privacy, cookies, legal). The newsletter form stays out so it does not
 * compete with the sign-up prompt on the tool page.
 */
function UnauthenticatedContent({ children }: { children: React.ReactNode }) {
  return <PageLayout hideNewsletter>{children}</PageLayout>;
}

export function AuthenticatedShell({ children }: { children: React.ReactNode }) {
  const { isAuthenticated, isLoading } = useGuestFirstAuth();

  // A signed-in session waits for Convex to confirm it, so the guest view never
  // flashes; a visitor without one gets the guest view straight from the server.
  if (isLoading) {
    return <SignedInShellSkeleton />;
  }

  // Tools closed: the account pages keep the public frame, without the tools' navigation.
  if (!isAuthenticated || isAppClosed()) {
    return <UnauthenticatedContent>{children}</UnauthenticatedContent>;
  }

  return <SignedInAppShell>{children}</SignedInAppShell>;
}

/** The signed-in app frame (sidebar, tours), for pages outside `(app)` such as pricing. */
export function SignedInAppShell({ children }: { children: React.ReactNode }) {
  return (
    <JourneyProgressProvider>
      <AuthenticatedContent>{children}</AuthenticatedContent>
    </JourneyProgressProvider>
  );
}
