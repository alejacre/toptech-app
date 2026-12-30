import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';

const mockUseConvexAuth = vi.fn();
const mockAuthToken = vi.fn<() => string | null>(() => 'session-token');
const mockPathname = vi.fn(() => '/cv-roast');
const mockSearch = vi.fn(() => '');
const mockLocale = vi.fn(() => 'es');

vi.mock('convex/react', () => ({
  useConvexAuth: () => mockUseConvexAuth(),
}));

vi.mock('@convex-dev/auth/react', () => ({
  useAuthToken: () => mockAuthToken(),
}));

vi.mock('next/navigation', () => ({
  useSearchParams: () => new URLSearchParams(mockSearch()),
}));

vi.mock('@/i18n/navigation', () => ({
  Link: ({ href, children, ...props }: React.AnchorHTMLAttributes<HTMLAnchorElement> & { href: string }) => (
    <a href={href} {...props}>
      {children}
    </a>
  ),
  usePathname: () => mockPathname(),
}));

vi.mock('next-intl', () => ({
  useTranslations: () => (key: string) => key,
  useLocale: () => mockLocale(),
}));

vi.mock('framer-motion', () => ({
  m: {
    div: ({ children, ...props }: React.PropsWithChildren<Record<string, unknown>>) => <div {...props}>{children}</div>,
  },
}));

vi.mock('@/lib/constants/design-tokens', () => ({
  ANIMATION: {
    entrance: { y: 20, stagger: 0.1 },
    duration: { fast: 0.2, normal: 0.3, slow: 0.5 },
    reveal: { duration: 0.5, offset: 40 },
    ease: { default: [0.25, 0.4, 0.25, 1], smooth: [0.4, 0, 0.2, 1], hero: [0.16, 1, 0.3, 1] },
  },
}));

vi.mock('@/components/auth/guest-preview', () => ({
  GuestPreview: ({ children, variant }: { children: React.ReactNode; variant?: string }) => (
    <div data-testid="guest-preview" data-variant={variant}>
      {children}
    </div>
  ),
}));

import { AuthGate } from '@/components/auth/auth-gate';

describe('AuthGate', () => {
  // The paid/free wording follows the Free plan's limits (coverLetter: 0, cvRoast: 1).
  it.each([
    ['coverLetter', 'paid'],
    ['cvRoast', 'free'],
  ] as const)('tells a guest whether %s is paid from the Free plan limits', (feature, variant) => {
    mockUseConvexAuth.mockReturnValue({ isLoading: false, isAuthenticated: false });
    render(
      <AuthGate previewContent={<div>Preview</div>} feature={feature}>
        <div>Protected</div>
      </AuthGate>,
    );
    expect(screen.getByTestId('guest-preview')).toHaveAttribute('data-variant', variant);
  });

  it('should show loading spinner when isLoading', () => {
    mockUseConvexAuth.mockReturnValue({ isLoading: true, isAuthenticated: false });
    const { container } = render(
      <AuthGate>
        <div>Protected</div>
      </AuthGate>,
    );
    expect(container.querySelector('.animate-spin')).toBeInTheDocument();
    expect(screen.queryByText('Protected')).not.toBeInTheDocument();
  });

  it('server-renders the guest preview while auth loads for a visitor without a session', () => {
    // No session cookie means no token: the visitor (or crawler) is a guest, so
    // the server HTML carries the preview instead of a spinner.
    mockUseConvexAuth.mockReturnValue({ isLoading: true, isAuthenticated: false });
    mockAuthToken.mockReturnValueOnce(null);
    render(
      <AuthGate previewContent={<div>Preview</div>}>
        <div>Protected</div>
      </AuthGate>,
    );
    expect(screen.getByTestId('guest-preview')).toBeInTheDocument();
    expect(screen.queryByText('Protected')).not.toBeInTheDocument();
  });

  it('should render children when authenticated', () => {
    mockUseConvexAuth.mockReturnValue({ isLoading: false, isAuthenticated: true });
    render(
      <AuthGate>
        <div>Protected Content</div>
      </AuthGate>,
    );
    expect(screen.getByText('Protected Content')).toBeInTheDocument();
  });

  it('should show login prompt when not authenticated and no preview', () => {
    mockUseConvexAuth.mockReturnValue({ isLoading: false, isAuthenticated: false });
    render(
      <AuthGate>
        <div>Protected</div>
      </AuthGate>,
    );
    expect(screen.queryByText('Protected')).not.toBeInTheDocument();
    expect(screen.getByText('title')).toBeInTheDocument();
    expect(screen.getByText('login')).toBeInTheDocument();
    expect(screen.getByText('signup')).toBeInTheDocument();
  });

  it('should show GuestPreview when not authenticated with previewContent', () => {
    mockUseConvexAuth.mockReturnValue({ isLoading: false, isAuthenticated: false });
    render(
      <AuthGate previewContent={<div>Preview</div>}>
        <div>Protected</div>
      </AuthGate>,
    );
    expect(screen.getByTestId('guest-preview')).toBeInTheDocument();
    expect(screen.getByText('Preview')).toBeInTheDocument();
    expect(screen.queryByText('Protected')).not.toBeInTheDocument();
  });

  it('sends guests back to the tool they were on after login', () => {
    mockUseConvexAuth.mockReturnValue({ isLoading: false, isAuthenticated: false });
    mockPathname.mockReturnValue('/cv-roast');
    mockSearch.mockReturnValue('');
    mockLocale.mockReturnValue('es');
    render(
      <AuthGate>
        <div>Protected</div>
      </AuthGate>,
    );
    const login = screen.getByRole('link', { name: /login/ });
    const signup = screen.getByRole('link', { name: /signup/ });
    expect(login).toHaveAttribute('href', '/auth/login?redirect=%2Fcv-roast');
    expect(signup).toHaveAttribute('href', '/auth/signup?redirect=%2Fcv-roast');
  });

  it('keeps the locale prefix and query string in the redirect', () => {
    mockUseConvexAuth.mockReturnValue({ isLoading: false, isAuthenticated: false });
    mockPathname.mockReturnValue('/pricing');
    mockSearch.mockReturnValue('plan=pro&period=quarterly');
    mockLocale.mockReturnValue('fr');
    render(
      <AuthGate>
        <div>Protected</div>
      </AuthGate>,
    );
    const login = screen.getByRole('link', { name: /login/ });
    expect(login).toHaveAttribute('href', '/auth/login?redirect=%2Ffr%2Fpricing%3Fplan%3Dpro%26period%3Dquarterly');
  });

  it('leaves an email parameter in the page URL out of the redirect', () => {
    mockUseConvexAuth.mockReturnValue({ isLoading: false, isAuthenticated: false });
    mockPathname.mockReturnValue('/mock-interview');
    mockSearch.mockReturnValue('utm_source=newsletter&email=ana%40example.com');
    mockLocale.mockReturnValue('es');
    render(
      <AuthGate>
        <div>Protected</div>
      </AuthGate>,
    );
    const login = screen.getByRole('link', { name: /login/ });
    const signup = screen.getByRole('link', { name: /signup/ });
    expect(login).toHaveAttribute('href', '/auth/login?redirect=%2Fmock-interview%3Futm_source%3Dnewsletter');
    expect(signup).toHaveAttribute('href', '/auth/signup?redirect=%2Fmock-interview%3Futm_source%3Dnewsletter');
  });
});
