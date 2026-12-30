import React from 'react';
import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render } from '../../../utils/render';
import { mockUseMutation, mockUseQuery } from '../../../mocks/convex';

const mocks = vi.hoisted(() => ({ signIn: vi.fn(), captureEvent: vi.fn() }));

vi.mock('next-intl', () => ({
  useTranslations: () => (key: string) => key,
  useLocale: () => 'es',
}));
vi.mock('next/navigation', () => ({
  useRouter: () => ({ replace: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock('@convex-dev/auth/react', () => ({ useAuthActions: () => ({ signIn: mocks.signIn }) }));
vi.mock('@/hooks/use-current-user', () => ({
  useCurrentUser: () => ({ isLoading: false, isAuthenticated: false, user: null }),
}));
vi.mock('@/hooks/use-posthog-capture', () => ({ usePostHogCapture: () => ({ captureEvent: mocks.captureEvent }) }));

import { AuthForm } from '@/components/auth/auth-form';

describe('Continue with LinkedIn', () => {
  beforeEach(() => {
    localStorage.clear();
    mocks.signIn.mockReset().mockResolvedValue({ signingIn: true });
    mocks.captureEvent.mockReset();
    mockUseQuery.mockReturnValue(undefined);
    mockUseMutation.mockReturnValue(vi.fn());
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it('stays hidden until the launch flag is on', () => {
    vi.stubEnv('NEXT_PUBLIC_LINKEDIN_AUTH_ENABLED', '');
    render(<AuthForm mode="login" />);
    expect(screen.queryByRole('button', { name: 'linkedin' })).toBeNull();
    expect(screen.getByRole('button', { name: 'google' })).toBeInTheDocument();
  });

  it('starts the LinkedIn sign-up and records the method', async () => {
    vi.stubEnv('NEXT_PUBLIC_LINKEDIN_AUTH_ENABLED', 'true');
    const user = userEvent.setup();
    render(<AuthForm mode="signup" />);
    await user.click(screen.getByRole('button', { name: 'linkedin' }));
    expect(mocks.signIn).toHaveBeenCalledWith('linkedin', expect.objectContaining({ redirectTo: expect.any(String) }));
    expect(mocks.captureEvent).toHaveBeenCalledWith('signup_started', { method: 'linkedin' });
    expect(JSON.parse(localStorage.getItem('toptech-signup-method') ?? '{}')).toMatchObject({ method: 'linkedin' });
  });
});
