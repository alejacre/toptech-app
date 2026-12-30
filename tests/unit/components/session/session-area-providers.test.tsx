import React from 'react';
import { render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ isLoading: true, token: null as string | null }));

vi.mock('@convex-dev/auth/react', () => ({
  useConvexAuth: () => ({ isLoading: mocks.isLoading }),
  useAuthToken: () => mocks.token,
}));
vi.mock('@/lib/convex-provider', () => ({
  ConvexClientProvider: ({ children }: React.PropsWithChildren) => <>{children}</>,
}));
vi.mock('@/components/shared/lazy-layout-extras', () => ({ LazyLayoutExtras: () => <span>extras</span> }));

import { SessionAreaProviders } from '@/components/session/session-area-providers';
import { SessionPendingGuard } from '@/components/session/session-pending-guard';
import { useSessionPending } from '@/lib/auth/session-source';
import type { SessionSource } from '@/lib/auth/session-source';

function PendingProbe(): React.ReactElement {
  return <output>{useSessionPending() ? 'pending' : 'settled'}</output>;
}

function renderArea(source: SessionSource) {
  return render(
    <SessionAreaProviders source={source}>
      <PendingProbe />
    </SessionAreaProviders>,
  );
}

beforeEach(() => {
  mocks.isLoading = true;
  mocks.token = null;
});

afterEach(() => {
  document.documentElement.removeAttribute('data-session');
});

describe('SessionAreaProviders', () => {
  it('is pending on a static page until Convex Auth has read the session', () => {
    renderArea('client');
    expect(screen.getByRole('status')).toHaveTextContent('pending');
    expect(screen.getByText('extras')).toBeInTheDocument();
  });

  it('is never pending where the server read the session cookie', () => {
    renderArea('server');
    expect(screen.getByRole('status')).toHaveTextContent('settled');
  });

  it('leaves the pre-paint mark alone while the session is being read', () => {
    document.documentElement.setAttribute('data-session', '');
    renderArea('client');
    expect(document.documentElement).toHaveAttribute('data-session');
  });

  it('sets the mark to the session once it is read', () => {
    mocks.isLoading = false;
    mocks.token = 'jwt';
    const { rerender } = renderArea('client');
    expect(document.documentElement).toHaveAttribute('data-session');
    // Signed out (here or in another tab): the next static page must show the guest view.
    mocks.token = null;
    rerender(
      <SessionAreaProviders source="client">
        <PendingProbe />
      </SessionAreaProviders>,
    );
    expect(document.documentElement).not.toHaveAttribute('data-session');
  });
});

describe('SessionPendingGuard', () => {
  it('renders the guest view and the placeholder for CSS to choose while pending', () => {
    const { container } = render(
      <SessionPendingGuard pending placeholder={<span>placeholder</span>}>
        <span>guest view</span>
      </SessionPendingGuard>,
    );
    expect(screen.getByText('guest view').closest('[data-session-guest]')).not.toBeNull();
    expect(screen.getByText('placeholder').closest('[data-session-placeholder]')).not.toBeNull();
    expect(container.children).toHaveLength(2);
  });

  it('keeps the same guest element once the session is known to be absent', () => {
    const { rerender } = render(
      <SessionPendingGuard pending placeholder={<span>placeholder</span>}>
        <input aria-label="guest field" />
      </SessionPendingGuard>,
    );
    const field = screen.getByRole('textbox', { name: 'guest field' });
    rerender(
      <SessionPendingGuard pending={false} placeholder={<span>placeholder</span>}>
        <input aria-label="guest field" />
      </SessionPendingGuard>,
    );
    expect(screen.getByRole('textbox', { name: 'guest field' })).toBe(field);
    expect(field.closest('[data-session-guest]')).toBeNull();
    expect(screen.queryByText('placeholder')).not.toBeInTheDocument();
  });
});
