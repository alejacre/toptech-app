import React from 'react';
import { act, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi, beforeEach } from 'vitest';

vi.mock('framer-motion', () => ({
  m: new Proxy(
    {},
    {
      get: (_target, tag: string) =>
        function MotionStub({ children, ...props }: React.PropsWithChildren<Record<string, unknown>>) {
          const { initial: _i, animate: _a, exit: _e, transition: _t, variants: _v, ...rest } = props;
          return React.createElement(tag, rest, children);
        },
    },
  ),
  AnimatePresence: ({ children }: React.PropsWithChildren) => <>{children}</>,
}));

vi.mock('@/hooks/use-current-user', () => ({
  useCurrentUser: () => ({ isLoading: false, isAuthenticated: true, user: { _id: 'user-1' } }),
}));

vi.mock('@/hooks/use-guest-first-auth', () => ({
  useGuestFirstAuth: () => ({ isLoading: false, isAuthenticated: true }),
}));

vi.mock('@/components/loading', () => ({ default: () => <div>loading</div> }));

import { FeaturePageShell } from '@/components/shared/feature-page-shell';
import { GuidedTour } from '@/components/shell/tour/guided-tour';
import { closeTour } from '@/components/shell/tour/tour-state';

function renderShell(featureKey: 'cv' | 'resume') {
  return render(
    <>
      <FeaturePageShell
        title="title"
        subtitle="subtitle"
        hasResult={false}
        isLoading={false}
        featureKey={featureKey}
        formContent={<div>form</div>}
        resultContent={<div>result</div>}
      />
      <GuidedTour />
    </>,
  );
}

// The app tour would open by itself once the cookie banner was answered.
beforeEach(() => {
  localStorage.setItem(
    'toptech-cookie-consent',
    JSON.stringify({ essential: true, analytics: false, preferences: false, timestamp: 1 }),
  );
});

afterEach(() => {
  act(() => closeTour('skipped'));
  localStorage.clear();
  sessionStorage.clear();
});

// Only the start (Tu búsqueda) onboarding tour remains: tool pages open no tour and
// offer no "How it works" replay, so nothing covers the form on a first visit.
describe('FeaturePageShell without tool tours', () => {
  it.each(['cv', 'resume'] as const)('opens no tour on the %s form', (featureKey) => {
    renderShell(featureKey);

    expect(screen.getByText('form')).toBeInTheDocument();
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'howItWorks' })).not.toBeInTheDocument();
  });

  it('marks no tour anchors on the tool page', () => {
    const { container } = renderShell('cv');

    expect(container.querySelector('[data-tour]')).toBeNull();
  });
});
