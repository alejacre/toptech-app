import React from 'react';
import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

const auth = vi.hoisted(() => ({ isLoading: false, isAuthenticated: false }));

vi.mock('framer-motion', () => ({
  m: { div: ({ children }: React.PropsWithChildren) => <div>{children}</div> },
}));
vi.mock('@/hooks/use-guest-first-auth', () => ({ useGuestFirstAuth: () => auth }));
vi.mock('@/components/loading', () => ({ default: () => <div>loading</div> }));
vi.mock('@/components/shared/history-sheet-button', () => ({
  HistorySheetButton: () => <button type="button">history</button>,
}));

import { FeaturePageShell } from '@/components/shared/feature-page-shell';

function renderShell() {
  return render(
    <FeaturePageShell
      title="title"
      subtitle="subtitle"
      hasResult={false}
      isLoading={false}
      featureKey="salary"
      formContent={<div>form</div>}
      resultContent={<div>result</div>}
      sidebarContent={<div>sessions</div>}
    />,
  );
}

describe('FeaturePageShell history entry', () => {
  it('offers the history to a signed-in user', () => {
    auth.isAuthenticated = true;
    renderShell();

    expect(screen.getByRole('button', { name: 'history' })).toBeInTheDocument();
  });

  // A guest has no saved analyses, and the empty panel told them to launch one they cannot run.
  it('hides the history from a guest', () => {
    auth.isAuthenticated = false;
    renderShell();

    expect(screen.queryByRole('button', { name: 'history' })).toBeNull();
    expect(screen.getByText('form')).toBeInTheDocument();
  });
});
