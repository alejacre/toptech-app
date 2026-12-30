import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { Id } from '../../../../convex/_generated/dataModel';

const session = vi.hoisted(() => ({
  isLoading: false,
  isAuthenticated: true,
  user: { _id: 'user_1' } as { _id: string } | null,
}));
vi.mock('@/hooks/use-current-user', () => ({ useCurrentUser: () => session }));
vi.mock('@/components/shared/detail-page-states', () => ({
  DetailPageLoading: () => <p>loading</p>,
  DetailPageNotFound: () => <p>not found</p>,
  DetailPageUnauthorized: () => <p>sign in</p>,
}));

import { SavedResultPage } from '@/components/tools/saved-result-page';

const row = (userId: string) => ({ userId: userId as Id<'users'>, title: 'Mi roast' });

function renderSaved(record: ReturnType<typeof row> | null | undefined) {
  render(<SavedResultPage record={record}>{(saved) => <p>{saved.title}</p>}</SavedResultPage>);
}

describe('SavedResultPage', () => {
  it("shows the owner's result", () => {
    renderSaved(row('user_1'));
    expect(screen.getByText('Mi roast')).toBeInTheDocument();
  });

  // Missing and non-owned rows look the same, so ids cannot be probed.
  it("hides someone else's result as not found", () => {
    renderSaved(row('user_2'));
    expect(screen.getByText('not found')).toBeInTheDocument();
    renderSaved(null);
    expect(screen.getAllByText('not found')).toHaveLength(2);
  });

  it('asks a visitor to sign in and waits for the row', () => {
    session.isAuthenticated = false;
    renderSaved(undefined);
    expect(screen.getByText('sign in')).toBeInTheDocument();
    session.isAuthenticated = true;
    renderSaved(undefined);
    expect(screen.getByText('loading')).toBeInTheDocument();
  });
});
