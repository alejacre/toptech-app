import React from 'react';
import { screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { render } from '../../../utils/render';

// The layout's Convex Auth provider reads the session cookie; this test is about what it wraps.
vi.mock('@/components/session/server-session-providers', () => ({
  ServerSessionProviders: ({ children }: React.PropsWithChildren) => <>{children}</>,
}));
vi.mock('@/components/i18n/area-messages', () => ({
  AreaMessages: ({ children }: React.PropsWithChildren) => <>{children}</>,
}));
vi.mock('@/components/shell/authenticated-shell', () => ({
  AuthenticatedShell: ({ children }: React.PropsWithChildren) => <>{children}</>,
}));
vi.mock('@/components/admin/admin-layout', () => ({
  AdminLayout: ({ children }: React.PropsWithChildren) => <>{children}</>,
}));

import AppLayout from '@/app/[locale]/(app)/layout';
import AdminRootLayout from '@/app/[locale]/admin/layout';

describe('session replay privacy boundary', () => {
  it.each([
    ['the signed-in app', AppLayout],
    ['the admin panel', AdminRootLayout],
  ])('masks %s from Clarity and PostHog replays', (_name, Layout) => {
    render(
      <Layout>
        <span>CV: 10 años en Amazon</span>
      </Layout>,
    );
    const boundary = screen.getByText('CV: 10 años en Amazon').parentElement;
    expect(boundary).toHaveAttribute('data-clarity-mask', 'true');
    expect(boundary).toHaveClass('ph-mask');
  });
});
