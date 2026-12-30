import React from 'react';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { getFunctionName } from 'convex/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render } from '../../../utils/render';
import { mockUseQuery } from '../../../mocks/convex';

const mocks = vi.hoisted(() => ({
  currentUser: {
    isLoading: false,
    isAuthenticated: true,
    user: { _id: 'user-1' },
  },
  replace: vi.fn(),
  searchParams: new URLSearchParams(),
  signIn: vi.fn(),
  onboardingStatus: undefined as { hasProfile: boolean; skippedOnboarding: boolean } | null | undefined,
  locale: 'es',
}));

vi.mock('next-intl', () => ({
  useTranslations: () => (key: string) => key,
  useLocale: () => mocks.locale,
}));

vi.mock('next/navigation', () => ({
  useRouter: () => ({ replace: mocks.replace }),
  useSearchParams: () => mocks.searchParams,
}));

vi.mock('@convex-dev/auth/react', () => ({
  useAuthActions: () => ({ signIn: mocks.signIn }),
}));

vi.mock('@/hooks/use-current-user', () => ({
  useCurrentUser: () => mocks.currentUser,
}));

vi.mock('@/hooks/use-posthog-capture', () => ({
  usePostHogCapture: () => ({ captureEvent: vi.fn() }),
}));

vi.mock('@/components/general/page-layout', () => ({
  default: ({ children }: React.PropsWithChildren) => <>{children}</>,
}));

import ResetPasswordPage from '@/app/[locale]/(session)/auth/reset-password/page';
import { AuthForm } from '@/components/auth/auth-form';
import { AuthPageShell } from '@/components/auth/auth-page-shell';

describe('auth redirect flow', () => {
  beforeEach(() => {
    mocks.searchParams = new URLSearchParams();
    mocks.signIn.mockResolvedValue({ signingIn: true });
    mocks.onboardingStatus = undefined;
    mocks.locale = 'es';
    mockUseQuery.mockImplementation((ref, args) => {
      if (args === 'skip') return undefined;
      const name = getFunctionName(ref as Parameters<typeof getFunctionName>[0]);
      return name === 'onboarding:getOnboardingStatus' ? mocks.onboardingStatus : undefined;
    });
  });

  it('goes back from the reset code to fix a mistyped email', async () => {
    const user = userEvent.setup();
    render(<ResetPasswordPage />);
    await user.type(screen.getByLabelText('emailLabel'), 'ana@gmial.com');
    await user.click(screen.getByRole('button', { name: 'submit' }));
    expect(await screen.findByLabelText('codeLabel')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'changeEmail' }));
    expect(screen.getByLabelText('emailLabel')).toHaveValue('ana@gmial.com');
  });

  it('tells a buyer on the way to the Pro checkout that sign-up is step 1 before paying', () => {
    mocks.searchParams = new URLSearchParams({ redirect: '/pricing?plan=pro&checkout=1&promo=CYBER99' });
    render(<AuthForm mode="signup" />);

    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('checkoutTitle');
    expect(screen.getByText('checkoutSubtitle')).toBeInTheDocument();
  });

  it('no longer treats the retired offer page as a checkout', () => {
    mocks.searchParams = new URLSearchParams({ redirect: '/oferta?checkout=1' });
    render(<AuthForm mode="signup" />);

    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('title');
  });

  it('keeps the usual header for any other sign-up', () => {
    render(<AuthForm mode="signup" />);

    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('title');
    expect(screen.queryByText('checkoutSubtitle')).not.toBeInTheDocument();
  });

  it('passes the sanitized B2B destination to Google and preserves it in auth links', async () => {
    const user = userEvent.setup();
    mocks.searchParams = new URLSearchParams('from=admin&redirect=%2Ffr%2Forganizations%2Forg-1%3Ftab%3Dstudents');
    render(<AuthForm mode="login" />);

    await user.click(screen.getByRole('button', { name: 'google' }));

    expect(mocks.signIn).toHaveBeenCalledWith('google', {
      redirectTo: '/fr/organizations/org-1?tab=students&auth_return=1',
    });
    expect(screen.getByRole('link', { name: 'forgotPassword' })).toHaveAttribute(
      'href',
      '/auth/reset-password?from=admin&redirect=%2Ffr%2Forganizations%2Forg-1%3Ftab%3Dstudents',
    );
  });

  it('returns authenticated admin logins to the internal admin gate', async () => {
    mocks.searchParams = new URLSearchParams('from=admin');
    render(<AuthPageShell mode="login" />);

    await waitFor(() => expect(mocks.replace).toHaveBeenCalledWith('/admin/login'));
  });

  it('returns an admin login without a destination to the admin gate of its locale', async () => {
    mocks.locale = 'fr';
    mocks.searchParams = new URLSearchParams('from=admin');
    render(<AuthPageShell mode="login" />);

    await waitFor(() => expect(mocks.replace).toHaveBeenCalledWith('/fr/admin/login'));
  });

  it('returns an admin login to the admin page it was sent from', async () => {
    mocks.locale = 'en';
    mocks.searchParams = new URLSearchParams('from=admin&redirect=%2Fen%2Fadmin%2Fusers');
    render(<AuthPageShell mode="login" />);

    await waitFor(() => expect(mocks.replace).toHaveBeenCalledWith('/en/admin/users'));
  });

  it('preserves the B2B destination through password recovery', () => {
    mocks.searchParams = new URLSearchParams('redirect=%2Ffr%2Forganizations%2Forg-1%3Ftab%3Dstudents');
    render(<ResetPasswordPage />);

    expect(screen.getByRole('link', { name: 'backToLogin' })).toHaveAttribute(
      'href',
      '/auth/login?redirect=%2Ffr%2Forganizations%2Forg-1%3Ftab%3Dstudents',
    );
  });

  describe('post-auth destination without an explicit redirect', () => {
    it('sends a brand-new account straight to onboarding instead of bouncing via the roadmap', async () => {
      mocks.onboardingStatus = { hasProfile: false, skippedOnboarding: false };
      render(<AuthPageShell mode="signup" />);

      await waitFor(() => expect(mocks.replace).toHaveBeenCalledWith('/onboarding'));
      expect(mocks.replace).toHaveBeenCalledTimes(1);
    });

    it('keeps returning users on their search home, including those who skipped onboarding', async () => {
      mocks.onboardingStatus = { hasProfile: true, skippedOnboarding: false };
      render(<AuthPageShell mode="login" />);
      await waitFor(() => expect(mocks.replace).toHaveBeenCalledWith('/job-search'));

      mocks.replace.mockClear();
      mocks.onboardingStatus = { hasProfile: false, skippedOnboarding: true };
      render(<AuthPageShell mode="login" />);
      await waitFor(() => expect(mocks.replace).toHaveBeenCalledWith('/job-search'));
    });

    it('holds the redirect until the onboarding status resolves so nobody sees the wrong page first', async () => {
      mocks.onboardingStatus = undefined;
      const { rerender } = render(<AuthPageShell mode="login" />);

      await new Promise((resolve) => setTimeout(resolve, 0));
      expect(mocks.replace).not.toHaveBeenCalled();

      mocks.onboardingStatus = { hasProfile: false, skippedOnboarding: false };
      rerender(<AuthPageShell mode="login" />);
      await waitFor(() => expect(mocks.replace).toHaveBeenCalledWith('/onboarding'));
    });

    it('keeps non-default locales in the fallback destinations', async () => {
      mocks.locale = 'fr';
      mocks.onboardingStatus = { hasProfile: false, skippedOnboarding: false };
      render(<AuthPageShell mode="signup" />);
      await waitFor(() => expect(mocks.replace).toHaveBeenCalledWith('/fr/onboarding'));

      mocks.replace.mockClear();
      mocks.onboardingStatus = { hasProfile: true, skippedOnboarding: false };
      render(<AuthPageShell mode="login" />);
      await waitFor(() => expect(mocks.replace).toHaveBeenCalledWith('/fr/job-search'));
    });

    it('honours an explicit redirect without consulting onboarding status', async () => {
      mocks.searchParams = new URLSearchParams('redirect=%2Fpricing%3Fplan%3Dpro%26checkout%3D1');
      render(<AuthPageShell mode="login" />);

      await waitFor(() => expect(mocks.replace).toHaveBeenCalledWith('/pricing?plan=pro&checkout=1'));
      const onboardingCalls = mockUseQuery.mock.calls.filter(
        ([ref]) => getFunctionName(ref as Parameters<typeof getFunctionName>[0]) === 'onboarding:getOnboardingStatus',
      );
      expect(onboardingCalls.length).toBeGreaterThan(0);
      expect(onboardingCalls.every(([, args]) => args === 'skip')).toBe(true);
    });
  });
});
