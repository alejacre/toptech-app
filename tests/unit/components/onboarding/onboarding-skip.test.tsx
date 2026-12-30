import React from 'react';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  skipOnboarding: vi.fn(),
  push: vi.fn(),
  analytics: { skipped: vi.fn(), error: vi.fn() },
}));

vi.mock('@/components/auth/auth-gate', () => ({
  AuthGate: ({ children }: React.PropsWithChildren) => <>{children}</>,
}));
vi.mock('convex/react', () => ({ useQuery: () => null, useMutation: () => mocks.skipOnboarding }));
vi.mock('@/i18n/navigation', () => ({
  Link: ({ href, children }: React.PropsWithChildren<{ href: string }>) => <a href={href}>{children}</a>,
  useRouter: () => ({ push: mocks.push }),
}));
vi.mock('@/lib/contexts/journey-progress', () => ({
  useJourneyProgress: () => ({ history: undefined, hasProfile: false }),
}));
vi.mock('@/app/[locale]/(app)/onboarding/_components/use-onboarding-analytics', () => ({
  useOnboardingAnalytics: () => mocks.analytics,
}));
vi.mock('@/app/[locale]/(app)/onboarding/_components/use-onboarding-wizard', () => ({
  useOnboardingWizard: () => ({
    state: { step: 'modeSelection', mode: null, aspirationAnswers: {}, quickModeAnswers: {} },
    dispatch: vi.fn(),
    isRestoringDraft: false,
    resumedFromDraft: false,
    profileJob: {},
  }),
}));

import OnboardingPageClient from '@/app/[locale]/(app)/onboarding/_components/onboarding-page-client';

beforeEach(() => {
  mocks.skipOnboarding.mockReset();
  mocks.push.mockReset();
  mocks.analytics.error.mockReset();
});

describe('Skipping onboarding', () => {
  it('goes to the localized home once the skip is saved', async () => {
    const user = userEvent.setup();
    mocks.skipOnboarding.mockResolvedValueOnce(null);
    render(<OnboardingPageClient />);

    await user.click(screen.getByRole('button', { name: 'skip' }));

    await waitFor(() => expect(mocks.push).toHaveBeenCalledWith('/job-search'));
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('tells the user when the skip could not be saved and stays', async () => {
    const user = userEvent.setup();
    mocks.skipOnboarding.mockRejectedValueOnce(new Error('offline'));
    render(<OnboardingPageClient />);

    await user.click(screen.getByRole('button', { name: 'skip' }));

    expect(await screen.findByRole('alert')).toHaveTextContent('error.generic');
    expect(mocks.push).not.toHaveBeenCalled();
    expect(mocks.analytics.error).toHaveBeenCalledWith({ step: 'mode_selection' });
  });
});
