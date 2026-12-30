import React from 'react';
import { screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render } from '../../../utils/render';

const { workspace } = vi.hoisted(() => ({
  workspace: {
    current: {} as { isAuthenticated: boolean; isLoading: boolean; organizations: unknown[]; invitations: unknown[] },
  },
}));
vi.mock('@/components/b2b/b2b-provider', () => ({ useB2BWorkspace: () => workspace.current }));
vi.mock('@/components/assistant/assistant-launcher', () => ({ AssistantLauncher: () => null }));
vi.mock('@/i18n/navigation', () => ({
  Link: ({ children, href }: React.PropsWithChildren<{ href: string }>) => <a href={href}>{children}</a>,
  usePathname: () => '/organizations',
}));
vi.mock('next/navigation', () => ({ useSearchParams: () => new URLSearchParams('') }));

import { B2BShell } from '@/components/b2b/b2b-shell';

describe('B2BShell', () => {
  beforeEach(() => {
    workspace.current = { isAuthenticated: false, isLoading: true, organizations: [], invitations: [] };
  });

  it('shows a loading state, never the page or a sign-in wall, while the session and roles resolve', () => {
    render(<B2BShell>student list</B2BShell>);
    expect(screen.getByRole('status', { name: 'loading' })).toBeInTheDocument();
    expect(screen.queryByText('student list')).not.toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'loginTitle' })).not.toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'deniedTitle' })).not.toBeInTheDocument();
  });

  it('asks a guest to sign in once the session resolves', () => {
    workspace.current = { ...workspace.current, isLoading: false };
    render(<B2BShell>student list</B2BShell>);
    expect(screen.getByRole('heading', { name: 'loginTitle' })).toBeInTheDocument();
    expect(screen.queryByText('student list')).not.toBeInTheDocument();
  });
});
