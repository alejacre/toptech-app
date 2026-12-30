import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';

const mockUseConvexAuth = vi.fn();
const mockAuthToken = vi.fn<() => string | null>();

vi.mock('convex/react', () => ({
  useConvexAuth: () => mockUseConvexAuth(),
}));
vi.mock('@convex-dev/auth/react', () => ({
  useAuthToken: () => mockAuthToken(),
}));
vi.mock('@/i18n/navigation', () => ({
  Link: ({ href, children, ...props }: React.AnchorHTMLAttributes<HTMLAnchorElement> & { href: string }) => (
    <a href={href} {...props}>
      {children}
    </a>
  ),
  usePathname: () => '/cv-roast',
}));
vi.mock('next-intl', () => ({ useTranslations: () => (key: string) => key }));

// The signed-in chrome is out of scope here; each piece is replaced by a marker.
vi.mock('@/lib/contexts/journey-progress', () => ({
  JourneyProgressProvider: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}));
vi.mock('@/components/shell/app-sidebar', () => ({
  AppSidebar: () => <nav data-testid="app-sidebar" />,
  useSidebarCollapsed: () => false,
}));
vi.mock('@/components/shell/mobile-shell-bar', () => ({ MobileShellBar: () => null }));
vi.mock('@/components/shell/mobile-journey-strip', () => ({ MobileJourneyStrip: () => null }));
vi.mock('@/components/shell/mobile-bottom-nav', () => ({
  MobileBottomNav: () => null,
  useShowsBottomNav: () => false,
}));
vi.mock('@/components/shell/mcp-connect', () => ({ McpConnectSheet: () => null }));
vi.mock('@/components/shell/tour/guided-tour', () => ({ GuidedTour: () => null }));
vi.mock('@/components/assistant/assistant-launcher', () => ({ AssistantLauncher: () => null }));
vi.mock('@/components/general/landing-navbar', () => ({ default: () => <header data-testid="guest-navbar" /> }));
vi.mock('@/components/general/footer', () => ({
  default: ({ hideNewsletter }: { hideNewsletter?: boolean }) => (
    <footer data-testid="guest-footer" data-newsletter={hideNewsletter ? 'hidden' : 'shown'} />
  ),
}));

import { AuthenticatedShell } from '@/components/shell/authenticated-shell';

function renderShell() {
  return render(
    <AuthenticatedShell>
      <h1>Tool page</h1>
    </AuthenticatedShell>,
  );
}

describe('AuthenticatedShell', () => {
  beforeEach(() => {
    mockAuthToken.mockReturnValue('session-token');
  });

  it('renders the page inside the guest shell while auth loads for a visitor without a session', () => {
    // Crawlers and first-time visitors carry no session cookie: the server HTML
    // must already hold the page, not a spinner.
    mockUseConvexAuth.mockReturnValue({ isLoading: true, isAuthenticated: false });
    mockAuthToken.mockReturnValue(null);
    renderShell();

    expect(screen.getByRole('heading', { level: 1, name: 'Tool page' })).toBeInTheDocument();
    expect(screen.getByTestId('guest-navbar')).toBeInTheDocument();
    expect(screen.queryByTestId('app-sidebar')).not.toBeInTheDocument();
  });

  // Guests on a tool page had no footer, so no privacy, cookie or legal links.
  it('gives a guest the public footer, without the newsletter form competing with the sign-up prompt', () => {
    mockUseConvexAuth.mockReturnValue({ isLoading: false, isAuthenticated: false });
    mockAuthToken.mockReturnValue(null);
    renderShell();

    expect(screen.getByTestId('guest-footer')).toHaveAttribute('data-newsletter', 'hidden');
  });

  it('holds the page behind a spinner while a signed-in session is being confirmed', () => {
    mockUseConvexAuth.mockReturnValue({ isLoading: true, isAuthenticated: false });
    renderShell();

    expect(screen.queryByRole('heading', { name: 'Tool page' })).not.toBeInTheDocument();
    expect(screen.queryByTestId('guest-navbar')).not.toBeInTheDocument();
  });

  it('renders the signed-in shell once authenticated', () => {
    mockUseConvexAuth.mockReturnValue({ isLoading: false, isAuthenticated: true });
    renderShell();

    expect(screen.getByTestId('app-sidebar')).toBeInTheDocument();
    expect(screen.getByRole('heading', { level: 1, name: 'Tool page' })).toBeInTheDocument();
    expect(screen.queryByTestId('guest-footer')).not.toBeInTheDocument();
  });
});
