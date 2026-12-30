import React from 'react';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render } from '../../../utils/render';
import { mockUseMutation, mockUseQuery } from '../../../mocks/convex';
import { MARKETING_OPT_IN_KEY } from '@/lib/newsletter/marketing-opt-in';

const mocks = vi.hoisted(() => ({
  currentUser: {
    isLoading: false,
    isAuthenticated: false,
    user: null as { _id: string; _creationTime: number } | null,
  },
  signIn: vi.fn(),
  subscribeSelf: vi.fn(),
  captureEvent: vi.fn(),
}));

vi.mock('next-intl', () => ({
  useTranslations: () => (key: string) => key,
  useLocale: () => 'fr',
}));
vi.mock('next/navigation', () => ({
  useRouter: () => ({ replace: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock('@convex-dev/auth/react', () => ({ useAuthActions: () => ({ signIn: mocks.signIn }) }));
vi.mock('@/hooks/use-current-user', () => ({ useCurrentUser: () => mocks.currentUser }));
vi.mock('@/hooks/use-posthog-capture', () => ({ usePostHogCapture: () => ({ captureEvent: mocks.captureEvent }) }));

import { AuthForm } from '@/components/auth/auth-form';
import { MarketingOptInSync } from '@/components/general/marketing-opt-in-sync';

describe('signup marketing opt-in', () => {
  beforeEach(() => {
    localStorage.clear();
    mocks.signIn.mockReset().mockResolvedValue({ signingIn: true });
    mocks.subscribeSelf.mockReset().mockResolvedValue({ success: true, alreadySubscribed: false });
    mockUseQuery.mockReturnValue(undefined);
    mockUseMutation.mockReturnValue(mocks.subscribeSelf);
    mocks.currentUser = { isLoading: false, isAuthenticated: false, user: null };
  });

  it('shows an unticked box on signup and none on login', () => {
    const { unmount } = render(<AuthForm mode="signup" />);
    expect(screen.getByRole('checkbox', { name: 'marketingOptIn' })).toHaveAttribute('aria-checked', 'false');
    unmount();
    render(<AuthForm mode="login" />);
    expect(screen.queryByRole('checkbox', { name: 'marketingOptIn' })).toBeNull();
  });

  it('remembers the tick through the Google redirect', async () => {
    const user = userEvent.setup();
    render(<AuthForm mode="signup" />);
    await user.click(screen.getByRole('checkbox', { name: 'marketingOptIn' }));
    await user.click(screen.getByRole('button', { name: 'google' }));
    expect(Number(localStorage.getItem(MARKETING_OPT_IN_KEY))).toBeGreaterThan(0);
  });

  it('remembers the tick through the email verification step', async () => {
    const user = userEvent.setup();
    render(<AuthForm mode="signup" />);
    await user.type(screen.getByLabelText('nameLabel'), 'Ana');
    await user.type(screen.getByLabelText('emailLabel'), 'ana@gmail.com');
    await user.type(screen.getByLabelText('passwordLabel'), 'a-long-password');
    await user.click(screen.getByRole('checkbox', { name: 'marketingOptIn' }));
    await user.click(screen.getByRole('button', { name: 'submit' }));
    await waitFor(() => expect(Number(localStorage.getItem(MARKETING_OPT_IN_KEY))).toBeGreaterThan(0));
  });

  it('stores nothing when the box stays unticked, and clears a stale tick', async () => {
    localStorage.setItem(MARKETING_OPT_IN_KEY, '1');
    const user = userEvent.setup();
    render(<AuthForm mode="signup" />);
    await user.click(screen.getByRole('button', { name: 'google' }));
    expect(localStorage.getItem(MARKETING_OPT_IN_KEY)).toBeNull();
  });

  it('subscribes the newly created account once and forgets the tick', async () => {
    localStorage.setItem(MARKETING_OPT_IN_KEY, String(Date.now() - 60_000));
    mocks.currentUser = { isLoading: false, isAuthenticated: true, user: { _id: 'u1', _creationTime: Date.now() } };
    render(<MarketingOptInSync />);
    await waitFor(() => expect(mocks.subscribeSelf).toHaveBeenCalledWith({ locale: 'fr' }));
    expect(mocks.subscribeSelf).toHaveBeenCalledTimes(1);
    expect(localStorage.getItem(MARKETING_OPT_IN_KEY)).toBeNull();
  });

  it('never applies a stale tick or one left before an existing account signed in', () => {
    const now = Date.now();
    mocks.currentUser = { isLoading: false, isAuthenticated: true, user: { _id: 'u1', _creationTime: now } };
    localStorage.setItem(MARKETING_OPT_IN_KEY, String(now - 2 * 60 * 60_000));
    const stale = render(<MarketingOptInSync />);
    stale.unmount();

    mocks.currentUser = {
      isLoading: false,
      isAuthenticated: true,
      user: { _id: 'u2', _creationTime: now - 30 * 24 * 60 * 60_000 },
    };
    localStorage.setItem(MARKETING_OPT_IN_KEY, String(now - 60_000));
    const existing = render(<MarketingOptInSync />);
    existing.unmount();

    expect(mocks.subscribeSelf).not.toHaveBeenCalled();
    expect(localStorage.getItem(MARKETING_OPT_IN_KEY)).toBeNull();
  });

  it('does nothing without a tick or before sign-in', () => {
    mocks.currentUser = { isLoading: false, isAuthenticated: true, user: { _id: 'u1', _creationTime: Date.now() } };
    const { unmount } = render(<MarketingOptInSync />);
    unmount();
    localStorage.setItem(MARKETING_OPT_IN_KEY, '1');
    mocks.currentUser = { isLoading: false, isAuthenticated: false, user: null };
    render(<MarketingOptInSync />);
    expect(mocks.subscribeSelf).not.toHaveBeenCalled();
    expect(localStorage.getItem(MARKETING_OPT_IN_KEY)).toBe('1');
  });
});

describe('password auth analytics', () => {
  beforeEach(() => {
    mocks.signIn.mockReset().mockResolvedValue({ signingIn: true });
  });

  // Account id only reaches PostHog: the typed address must never ride along.
  type User = ReturnType<typeof userEvent.setup>;
  it.each([
    {
      mode: 'signup' as const,
      event: 'signup_started',
      fillMode: (user: User) => user.type(screen.getByLabelText('nameLabel'), 'Ana'),
    },
    { mode: 'login' as const, event: 'login_completed', fillMode: async () => {} },
  ])('$mode sends $event with the method and no email', async ({ mode, event, fillMode }) => {
    const user = userEvent.setup();
    render(<AuthForm mode={mode} />);
    await fillMode(user);
    await user.type(screen.getByLabelText('emailLabel'), 'Ana@Example.com');
    await user.type(screen.getByLabelText('passwordLabel'), 'a-long-password');
    await user.click(screen.getByRole('button', { name: 'submit' }));

    await waitFor(() => expect(mocks.captureEvent).toHaveBeenCalledWith(event, { method: 'password' }));
    expect(JSON.stringify(mocks.captureEvent.mock.calls).toLowerCase()).not.toContain('ana@example.com');
  });
});
