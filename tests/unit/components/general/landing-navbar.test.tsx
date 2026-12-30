import React from 'react';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  captureCta: vi.fn(),
  menuOpen: false,
  session: { isLoading: false, isAuthenticated: false, isSessionPending: false },
  currentUser: { isLoading: false, isAuthenticated: false, user: null as { name: string; email: string } | null },
}));

vi.mock('next-intl', () => ({
  useTranslations: (namespace: string) => (key: string) => `${namespace}.${key}`,
  useLocale: () => 'es',
}));
vi.mock('@/i18n/navigation', () => ({
  Link: ({ href, children, ...props }: React.PropsWithChildren<{ href: string }>) => (
    <a href={href} {...props}>
      {children}
    </a>
  ),
  usePathname: () => '/pricing',
  useRouter: () => ({ push: vi.fn() }),
}));
vi.mock('@convex-dev/auth/react', () => ({ useAuthActions: () => ({ signOut: vi.fn() }) }));
vi.mock('@/hooks/use-current-user', () => ({ useCurrentUser: () => mocks.currentUser }));
vi.mock('@/hooks/use-guest-first-auth', () => ({ useGuestFirstAuth: () => mocks.session }));
vi.mock('@/hooks/use-posthog-capture', () => ({ usePostHogCapture: () => ({ captureCta: mocks.captureCta }) }));
vi.mock('@/lib/mobile-menu-context', () => ({ useMobileMenu: () => ({ isOpen: mocks.menuOpen, setIsOpen: vi.fn() }) }));
vi.mock('@/components/shared/locale-switcher', () => ({
  LocaleSwitcher: () => null,
  LocaleSwitcherInline: () => null,
}));
vi.mock('@/components/shared/profile-avatar', () => ({ ProfileAvatar: () => null }));
vi.mock('@/components/shared/brand-mark', () => ({ BrandMark: () => null }));

import LandingNavbar from '@/components/general/landing-navbar';
import { FOOTER_LINKS } from '@/components/general/footer';

/** The guest navbar's visible links, as [label, href]. */
function navLinks(): [string, string | null][] {
  return within(screen.getByRole('navigation'))
    .getAllByRole('link')
    .map((link) => [link.textContent ?? '', link.getAttribute('href')]);
}

beforeEach(() => {
  mocks.captureCta.mockReset();
  mocks.menuOpen = false;
  mocks.session = { isLoading: false, isAuthenticated: false, isSessionPending: false };
  mocks.currentUser = { isLoading: false, isAuthenticated: false, user: null };
});

// The audit: the landing showed "Cómo funciona / Precios / FAQ" with "Analizar mi CV gratis",
// while /pricing, /oferta and /resources showed "Herramientas / … / Empezar".
describe('guest navigation', () => {
  it('shows the landing sections and its one CTA on every public page', () => {
    const { unmount } = render(<LandingNavbar onLanding />);
    const landing = navLinks().map(([label]) => label);
    unmount();
    render(<LandingNavbar />);
    expect(navLinks().map(([label]) => label)).toEqual(landing);
    expect(landing).toEqual([
      'TŌPTĒCH',
      'nav.links.tools',
      'nav.links.howItWorks',
      'nav.links.pricing',
      'nav.links.resources',
      'nav.links.faq',
      'nav.login',
      'landing.hero.cta',
    ]);
    // Herramientas is a plain link to the tools index, not the signed-in dropdown.
    expect(screen.queryByRole('button', { name: /nav\.links\.tools/ })).not.toBeInTheDocument();
  });

  it('links the sections in place on the landing and back to it elsewhere', () => {
    const { unmount } = render(<LandingNavbar onLanding />);
    expect(navLinks().slice(1, 6)).toEqual([
      ['nav.links.tools', '/tools'],
      ['nav.links.howItWorks', '#how-it-works'],
      ['nav.links.pricing', '#pricing'],
      ['nav.links.resources', '/resources'],
      ['nav.links.faq', '#faq'],
    ]);
    unmount();
    render(<LandingNavbar />);
    expect(navLinks().slice(1, 6)).toEqual([
      ['nav.links.tools', '/tools'],
      ['nav.links.howItWorks', '/#how-it-works'],
      ['nav.links.pricing', '/pricing'],
      ['nav.links.resources', '/resources'],
      ['nav.links.faq', '/#faq'],
    ]);
  });

  it('records the same CTA text from any page, and the landing version only on the landing', async () => {
    const user = userEvent.setup();
    const { unmount } = render(<LandingNavbar onLanding />);
    await user.click(screen.getByRole('link', { name: /landing\.hero\.cta/ }));
    expect(mocks.captureCta).toHaveBeenLastCalledWith(
      'navbar',
      expect.objectContaining({ cta_text: 'landing.hero.cta', landing_version: expect.anything() }),
    );
    unmount();
    render(<LandingNavbar />);
    await user.click(screen.getByRole('link', { name: /landing\.hero\.cta/ }));
    expect(mocks.captureCta).toHaveBeenLastCalledWith('navbar', { cta_text: 'landing.hero.cta' });
  });

  it('gives the phone menu the same sections and CTA', () => {
    mocks.menuOpen = true;
    render(<LandingNavbar />);
    const menu = screen.getByRole('dialog');
    expect(within(menu).getByRole('link', { name: /landing\.hero\.cta/ })).toHaveAttribute('href', '/auth/signup');
    for (const [label, href] of [
      ['nav.links.tools', '/tools'],
      ['nav.links.howItWorks', '/#how-it-works'],
      ['nav.links.pricing', '/pricing'],
      ['nav.links.resources', '/resources'],
      ['nav.links.faq', '/#faq'],
    ]) {
      expect(within(menu).getByRole('link', { name: label })).toHaveAttribute('href', href);
    }
    expect(within(menu).queryByRole('link', { name: 'nav.links.cvRoast' })).not.toBeInTheDocument();
  });

  // Recursos left the guest navbar, so the footer of every public page links it.
  it('keeps Recursos one click away from the footer', () => {
    expect(FOOTER_LINKS).toContainEqual({ key: 'resources', href: '/resources' });
  });
});

// A static page cannot know the session on the server: the navbar must never show a
// signed-in visitor the guest CTA while it is pending or being confirmed.
describe('session states on a statically rendered page', () => {
  it('renders the guest view and a same-place placeholder while the session is pending', () => {
    mocks.session = { isLoading: false, isAuthenticated: false, isSessionPending: true };
    const { container } = render(<LandingNavbar />);
    const cta = screen.getByRole('link', { name: /landing\.hero\.cta/ });
    // CSS shows exactly one of them, from the pre-paint session mark on <html>.
    expect(cta.closest('[data-session-guest]')).not.toBeNull();
    expect(container.querySelectorAll('[data-session-placeholder] [data-testid="nav-placeholder"]')).toHaveLength(2);
  });

  it('marks nothing once the session is known to be absent', () => {
    const { container } = render(<LandingNavbar />);
    expect(container.querySelector('[data-session-guest]')).toBeNull();
    expect(container.querySelector('[data-session-placeholder]')).toBeNull();
    expect(screen.queryByTestId('nav-placeholder')).not.toBeInTheDocument();
  });

  it('shows only placeholders while Convex confirms a stored session', () => {
    mocks.session = { isLoading: true, isAuthenticated: false, isSessionPending: false };
    render(<LandingNavbar />);
    expect(screen.queryByRole('link', { name: /landing\.hero\.cta/ })).not.toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'nav.login' })).not.toBeInTheDocument();
    expect(screen.getAllByTestId('nav-placeholder')).toHaveLength(2);
  });

  it('keeps the placeholders until the signed-in user has loaded', () => {
    mocks.session = { isLoading: false, isAuthenticated: true, isSessionPending: false };
    mocks.currentUser = { isLoading: true, isAuthenticated: true, user: null };
    render(<LandingNavbar />);
    expect(screen.queryByRole('link', { name: /landing\.hero\.cta/ })).not.toBeInTheDocument();
    expect(screen.getAllByTestId('nav-placeholder')).toHaveLength(2);
  });

  it('shows the signed-in nav once the user has loaded', () => {
    mocks.session = { isLoading: false, isAuthenticated: true, isSessionPending: false };
    mocks.currentUser = { isLoading: false, isAuthenticated: true, user: { name: 'Ana', email: 'ana@example.com' } };
    render(<LandingNavbar />);
    expect(screen.getByRole('link', { name: /nav\.links\.home/ })).toHaveAttribute('href', '/job-search');
    expect(screen.queryByRole('link', { name: /landing\.hero\.cta/ })).not.toBeInTheDocument();
    expect(screen.queryByTestId('nav-placeholder')).not.toBeInTheDocument();
  });

  it.each([
    ['pending', { isLoading: false, isAuthenticated: false, isSessionPending: true }],
    ['being confirmed', { isLoading: true, isAuthenticated: false, isSessionPending: false }],
  ])('keeps the guest links and CTA out of the phone menu while the session is %s', (_state, session) => {
    mocks.session = session;
    mocks.menuOpen = true;
    render(<LandingNavbar />);
    const menu = screen.getByRole('dialog');
    expect(within(menu).queryByRole('link', { name: /landing\.hero\.cta/ })).not.toBeInTheDocument();
    expect(within(menu).queryByRole('link', { name: 'nav.login' })).not.toBeInTheDocument();
    expect(within(menu).queryByRole('link', { name: 'nav.links.pricing' })).not.toBeInTheDocument();
    expect(within(menu).getByTestId('mobile-menu-placeholder')).toBeInTheDocument();
  });
});
