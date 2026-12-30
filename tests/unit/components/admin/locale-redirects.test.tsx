import { render } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const nav = vi.hoisted(() => ({
  replace: vi.fn(),
  push: vi.fn(),
  pathname: '/en/admin/users',
  locale: 'en',
  user: { isLoading: false, isAuthenticated: false, user: null as null | { isAdmin?: boolean } },
}));

vi.mock('next/navigation', () => ({
  usePathname: () => nav.pathname,
  useSearchParams: () => new URLSearchParams('req=req_123'),
}));
vi.mock('next-intl', () => ({
  useTranslations: () => (key: string) => key,
  useLocale: () => nav.locale,
}));
// next-intl's getPathname under the app's 'as-needed' prefix: Spanish has none, the rest /<locale>.
// Its router localizes the same way, in the current locale.
vi.mock('@/i18n/navigation', async () => {
  const { routing } = await vi.importActual<typeof import('@/i18n/routing')>('@/i18n/routing');
  const getPathname = ({ href, locale }: { href: string; locale: string }) =>
    locale === routing.defaultLocale ? href : `/${locale}${href === '/' ? '' : href}`;
  return {
    getPathname,
    useRouter: () => ({
      replace: (href: string) => nav.replace(getPathname({ href, locale: nav.locale })),
      push: (href: string) => nav.push(getPathname({ href, locale: nav.locale })),
    }),
    Link: ({ href, children }: { href: string; children: React.ReactNode }) => <a href={href}>{children}</a>,
  };
});
vi.mock('@/hooks/use-current-user', () => ({ useCurrentUser: () => nav.user }));
vi.mock('convex/react', () => ({
  useConvex: () => ({ query: vi.fn(() => new Promise(() => {})) }),
  useQueries: () => ({}),
}));
vi.mock('@/components/general/page-layout', () => ({
  default: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}));
vi.mock('@/components/admin/admin-sidebar', () => ({ AdminSidebar: () => null }));
vi.mock('@/components/admin/mobile-nav-variants', () => ({ MobileNav: () => null, MobileTopBar: () => null }));

import { AdminLayout } from '@/components/admin/admin-layout';
import AdminLoginPage from '@/app/[locale]/admin/login/page';
import { ConsentView } from '@/components/oauth/consent-view';

beforeEach(() => {
  nav.replace.mockReset();
  nav.push.mockReset();
  nav.locale = 'en';
  nav.pathname = '/en/admin/users';
  nav.user = { isLoading: false, isAuthenticated: false, user: null };
});

describe('locale-aware auth redirects', () => {
  it('admin layout sends a signed-out visitor to the login of their locale, back to the page they wanted', () => {
    render(<AdminLayout>content</AdminLayout>);
    expect(nav.replace).toHaveBeenCalledWith('/en/auth/login?from=admin&redirect=%2Fen%2Fadmin%2Fusers');
  });

  it('admin layout keeps a non-admin in their locale', () => {
    nav.user = { isLoading: false, isAuthenticated: true, user: { isAdmin: false } };
    render(<AdminLayout>content</AdminLayout>);
    expect(nav.replace).toHaveBeenCalledWith('/en');
  });

  it('keeps Spanish paths unprefixed', () => {
    nav.locale = 'es';
    nav.pathname = '/admin/users';
    render(<AdminLayout>content</AdminLayout>);
    expect(nav.replace).toHaveBeenCalledWith('/auth/login?from=admin&redirect=%2Fadmin%2Fusers');
  });

  it('admin login page sends a signed-out visitor to the localized login and back to the localized admin login', () => {
    nav.locale = 'fr';
    render(<AdminLoginPage />);
    expect(nav.replace).toHaveBeenCalledWith('/fr/auth/login?from=admin&redirect=%2Ffr%2Fadmin%2Flogin');
  });

  it('admin login page sends an admin to the localized admin home', () => {
    nav.locale = 'it';
    nav.user = { isLoading: false, isAuthenticated: true, user: { isAdmin: true } };
    render(<AdminLoginPage />);
    expect(nav.replace).toHaveBeenCalledWith('/it/admin');
  });

  it('OAuth consent sends a signed-out visitor to the localized login and back to the localized consent', () => {
    render(<ConsentView />);
    const returnTo = '/en/oauth/authorize?req=req_123';
    expect(nav.replace).toHaveBeenCalledWith(`/en/auth/login?redirect=${encodeURIComponent(returnTo)}`);
  });
});
