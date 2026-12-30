import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render } from '../../../utils/render';

const mocks = vi.hoisted(() => ({
  searchParams: new URLSearchParams(),
  signIn: vi.fn(),
  locale: 'en',
}));

vi.mock('next-intl', () => ({
  useTranslations: () => (key: string) => key,
  useLocale: () => mocks.locale,
}));
vi.mock('next/navigation', () => ({ useSearchParams: () => mocks.searchParams }));
vi.mock('@convex-dev/auth/react', () => ({ useAuthActions: () => ({ signIn: mocks.signIn }) }));
vi.mock('@/hooks/use-posthog-capture', () => ({ usePostHogCapture: () => ({ captureEvent: vi.fn() }) }));
// next-intl's getPathname under the app's 'as-needed' prefix: Spanish has none, the rest /<locale>.
vi.mock('@/i18n/navigation', () => ({
  getPathname: ({ href, locale }: { href: string; locale: string }) => (locale === 'es' ? href : `/${locale}${href}`),
  Link: ({ href, children }: { href: string; children: React.ReactNode }) => <a href={href}>{children}</a>,
}));

import { AuthForm } from '@/components/auth/auth-form';
import { capturePendingTouch, clearStoredTouch } from '@/lib/acquisition';

beforeEach(() => {
  mocks.searchParams = new URLSearchParams();
  mocks.signIn.mockReset().mockResolvedValue({ signingIn: true });
  mocks.locale = 'en';
  clearStoredTouch();
});

async function clickGoogle(mode: 'login' | 'signup') {
  const user = userEvent.setup();
  render(<AuthForm mode={mode} />);
  await user.click(screen.getByRole('button', { name: 'google' }));
  return mocks.signIn.mock.calls[0];
}

describe('Google sign-in redirect without an explicit destination', () => {
  it.each(['login', 'signup'] as const)(
    'returns to the %s page of the same locale, whose shell routes by onboarding state',
    async (mode) => {
      expect(await clickGoogle(mode)).toEqual(['google', { redirectTo: `/en/auth/${mode}?auth_return=1` }]);
    },
  );

  it('keeps Spanish unprefixed', async () => {
    mocks.locale = 'es';
    expect(await clickGoogle('login')).toEqual(['google', { redirectTo: '/auth/login?auth_return=1' }]);
  });

  it('sends an admin login back to the admin gate of the same locale', async () => {
    mocks.locale = 'it';
    mocks.searchParams = new URLSearchParams('from=admin');
    expect(await clickGoogle('login')).toEqual(['google', { redirectTo: '/it/admin/login?auth_return=1' }]);
  });

  it('keeps an explicit safe redirect as given', async () => {
    mocks.searchParams = new URLSearchParams('redirect=%2Fen%2Fapplications');
    expect(await clickGoogle('login')).toEqual(['google', { redirectTo: '/en/applications?auth_return=1' }]);
  });

  // A static page reads the session from browser storage, which only a page that read
  // the session cookie fills: the OAuth round trip comes back through the auth page.
  it.each([
    ['/en/pricing?plan=pro&checkout=1', 'login'],
    ['/enterprise', 'signup'],
    ['/fr', 'login'],
  ] as const)('returns to a static page (%s) through the %s page', async (destination, mode) => {
    mocks.searchParams = new URLSearchParams({ redirect: destination });
    expect(await clickGoogle(mode)).toEqual([
      'google',
      { redirectTo: `/en/auth/${mode}?${new URLSearchParams({ redirect: destination })}&auth_return=1` },
    ]);
  });

  it('carries the unconsented landing campaign through the provider round trip', async () => {
    capturePendingTouch({ source: 'linkedin', campaign: 'oct', clickIdType: 'li_fat_id' }, Date.now());
    mocks.searchParams = new URLSearchParams('redirect=%2Fen%2Foferta%3Fcheckout%3D1');
    expect(await clickGoogle('signup')).toEqual([
      'google',
      { redirectTo: '/en/oferta?checkout=1&auth_return=1&utm_source=linkedin&utm_campaign=oct&li_fat_id=' },
    ]);
  });
});
