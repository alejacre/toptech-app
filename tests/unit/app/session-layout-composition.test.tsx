import React from 'react';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

// Which Convex Auth provider each area mounts decides whether its pages can be static:
// the server one reads the session cookie (dynamic), the client one reads browser storage.
vi.mock('@/components/session/server-session-providers', () => ({
  ServerSessionProviders: ({ children }: React.PropsWithChildren) => <div data-providers="server">{children}</div>,
}));
vi.mock('@/components/session/client-session-providers', () => ({
  ClientSessionProviders: ({ children }: React.PropsWithChildren) => <div data-providers="client">{children}</div>,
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
vi.mock('@/components/b2b/b2b-shell', () => ({ B2BShell: ({ children }: React.PropsWithChildren) => <>{children}</> }));
vi.mock('@/components/b2b/b2b-provider', () => ({
  B2BWorkspaceProvider: ({ children }: React.PropsWithChildren) => <>{children}</>,
}));
vi.mock('@/components/general/page-layout', () => ({
  default: ({ children }: React.PropsWithChildren) => <>{children}</>,
}));
vi.mock('@/components/shared/feature-error', () => ({ FeatureError: () => <p>error view</p> }));

import PublicLayout from '@/app/[locale]/(public)/layout';
import SessionLayout from '@/app/[locale]/(session)/layout';
import AppLayout from '@/app/[locale]/(app)/layout';
import B2BLayout from '@/app/[locale]/(b2b)/layout';
import AdminRootLayout from '@/app/[locale]/admin/layout';
import LocaleNotFound from '@/app/[locale]/not-found';
import LocaleError from '@/app/[locale]/error';

function providersAround(text: string): string | null {
  return screen.getByText(text).closest('[data-providers]')?.getAttribute('data-providers') ?? null;
}

describe('Convex Auth provider per route group', () => {
  it('reads the session in the browser on the static marketing pages', () => {
    render(
      <PublicLayout>
        <span>page</span>
      </PublicLayout>,
    );
    expect(providersAround('page')).toBe('client');
  });

  it.each([
    ['the auth pages an OAuth sign-in returns to', SessionLayout],
    ['the app', AppLayout],
    ['the B2B workspace', B2BLayout],
    ['the admin panel', AdminRootLayout],
  ])('reads the session cookie on the server for %s', (_area, Layout) => {
    render(
      <Layout>
        <span>page</span>
      </Layout>,
    );
    expect(providersAround('page')).toBe('server');
  });

  it('mounts the client providers in the locale not-found and error pages, which replace every group', () => {
    render(<LocaleNotFound />);
    expect(screen.getByRole('heading', { level: 1 }).closest('[data-providers]')).toHaveAttribute(
      'data-providers',
      'client',
    );
    render(<LocaleError error={new Error('boom')} reset={() => {}} />);
    expect(providersAround('error view')).toBe('client');
  });

  it('keeps every Convex provider out of the locale root layout, which wraps the static pages', () => {
    const source = readFileSync(path.resolve(__dirname, '../../../src/app/[locale]/layout.tsx'), 'utf8');
    expect(source).not.toMatch(/@convex-dev\/auth|session-providers|convex-provider|<ConvexClientProvider/);
  });
});
