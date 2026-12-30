import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { getFunctionName } from 'convex/server';
import { describe, expect, it, vi } from 'vitest';
import { mockUseMutation, mockUseQuery } from '../../../mocks/convex';
import { render } from '../../../utils/render';

import AdminNewsletterPage from '@/app/[locale]/admin/(protected)/newsletter/page';

function renderPage() {
  mockUseMutation.mockReturnValue(vi.fn() as never);
  mockUseQuery.mockImplementation(((ref: unknown) => {
    const name = getFunctionName(ref as never);
    if (name === 'newsletter:listSubscribers') {
      return [
        { _id: 's1', email: 'ana@example.com', status: 'active', subscribedAt: 1, source: 'signup' },
        { _id: 's2', email: 'bea@example.com', status: 'unsubscribed', subscribedAt: 1, source: 'signup' },
      ];
    }
    if (name === 'users:getAdmins') return [{ _id: 'u1', email: 'admin@example.com' }];
    return undefined;
  }) as never);
  render(<AdminNewsletterPage />);
}

describe('AdminNewsletterPage subscribers', () => {
  it('opens the subscribers in a sheet instead of a second section', async () => {
    const user = userEvent.setup();
    renderPage();

    expect(screen.queryByRole('dialog')).toBeNull();
    await user.click(screen.getByRole('button', { name: 'viewSubscribers' }));
    const sheet = await screen.findByRole('dialog');
    expect(within(sheet).getByRole('heading', { name: 'subscribers' })).toBeInTheDocument();
    expect(within(sheet).getByText('activeCount')).toBeInTheDocument();
    // Only what keeps someone from getting the newsletter is marked.
    expect(within(sheet).getByText('unsubscribed')).toBeInTheDocument();
    expect(within(sheet).queryByText('active')).not.toBeInTheDocument();
  });

  it('confirms removing an admin inside the sheet, without a second dialog', async () => {
    const user = userEvent.setup();
    renderPage();
    const setAdmin = vi.fn().mockResolvedValue(undefined);
    mockUseMutation.mockReturnValue(setAdmin as never);
    await user.click(screen.getByRole('button', { name: 'viewSubscribers' }));
    const sheet = await screen.findByRole('dialog');

    await user.click(within(sheet).getByRole('button', { name: 'admins.removeFor' }));
    expect(setAdmin).not.toHaveBeenCalled();
    expect(screen.getAllByRole('dialog')).toHaveLength(1);
    await user.click(within(sheet).getByRole('button', { name: 'admins.removeDialog.confirm' }));

    expect(setAdmin).toHaveBeenCalledWith({ email: 'admin@example.com', isAdmin: false });
  });
});
