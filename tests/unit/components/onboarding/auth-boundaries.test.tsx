import React from 'react';
import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

// The layout's Convex Auth provider reads the session cookie; this test is about what it wraps.
vi.mock('@/components/session/server-session-providers', () => ({
  ServerSessionProviders: ({ children }: React.PropsWithChildren) => <>{children}</>,
}));
vi.mock('@/components/i18n/area-messages', () => ({
  AreaMessages: ({ children }: React.PropsWithChildren) => <>{children}</>,
}));
vi.mock('@/components/shell/authenticated-shell', () => ({
  AuthenticatedShell: () => <div data-testid="authenticated-shell" />,
}));

vi.mock('@/components/auth/auth-gate', () => ({
  AuthGate: () => <div data-testid="auth-gate" />,
}));

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn() }),
}));

import AppLayout from '@/app/[locale]/(app)/layout';
import OnboardingPageClient from '@/app/[locale]/(app)/onboarding/_components/onboarding-page-client';

describe('authenticated app boundaries', () => {
  it('keeps all app routes inside AuthenticatedShell', () => {
    render(
      <AppLayout>
        <div>private content</div>
      </AppLayout>,
    );

    expect(screen.getByTestId('authenticated-shell')).toBeInTheDocument();
  });

  it('keeps onboarding behind AuthGate', () => {
    render(<OnboardingPageClient />);

    const authGate = screen.getByTestId('auth-gate');
    expect(authGate).toBeInTheDocument();
    expect(authGate.parentElement).toHaveClass('contents', 'ph-no-capture');
  });
});
