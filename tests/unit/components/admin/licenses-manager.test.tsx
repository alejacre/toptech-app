import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { getFunctionName } from 'convex/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { mockUseMutation, mockUseQuery } from '../../../mocks/convex';
import { render } from '../../../utils/render';
import { AdminLicensesManager } from '@/components/admin/licenses-manager';

const mutations = {
  'timedLicenses:create': vi.fn(),
  'timedLicenses:revoke': vi.fn(),
};

const LICENSE = {
  _id: 'lic_1',
  name: 'Charla de ejemplo',
  code: 'abc123',
  state: 'upcoming',
  startsAt: Date.UTC(2026, 10, 10, 17),
  endsAt: Date.UTC(2026, 10, 10, 19),
  seats: 50,
  redeemed: 3,
};

const headings = () => screen.getAllByRole('heading', { level: 2 }).map((heading) => heading.textContent);

beforeEach(() => {
  for (const mutation of Object.values(mutations)) mutation.mockReset().mockResolvedValue(undefined);
  mockUseMutation.mockImplementation(
    ((ref: unknown) => mutations[getFunctionName(ref as never) as keyof typeof mutations] ?? vi.fn()) as never,
  );
  mockUseQuery.mockReturnValue([LICENSE]);
});

describe('AdminLicensesManager', () => {
  it('leads with the list when there are licences and with the form when there are none', () => {
    const { unmount } = render(<AdminLicensesManager />);
    expect(headings()).toEqual(['listTitle', 'createTitle']);
    unmount();

    mockUseQuery.mockReturnValue([]);
    render(<AdminLicensesManager />);
    expect(headings()).toEqual(['createTitle', 'listTitle']);
  });

  it('asks only for name, start and seats, and says when the licence ends once the start is set', () => {
    mockUseQuery.mockReturnValue([]);
    render(<AdminLicensesManager />);

    expect(screen.getByLabelText('name')).toBeInTheDocument();
    expect(screen.getByLabelText('seats')).toHaveValue(50);
    expect(screen.queryByTestId('license-ends')).not.toBeInTheDocument();

    fireEvent.change(screen.getByLabelText('startsAt'), { target: { value: '2026-11-10T18:00' } });
    expect(screen.getByTestId('license-ends')).toHaveTextContent('endsAt');
  });

  it('shows the path each licence is redeemed at in its row', () => {
    render(<AdminLicensesManager />);
    expect(screen.getByText('/l/abc123')).toBeInTheDocument();
  });

  it('keeps copying the link in the row and revoking in its menu', async () => {
    const user = userEvent.setup();
    render(<AdminLicensesManager />);

    expect(screen.getByRole('button', { name: 'copy' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'revoke' })).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'more' }));
    await user.click(await screen.findByRole('menuitem', { name: 'revoke' }));

    const dialog = await screen.findByRole('dialog', { name: 'revokeTitle' });
    expect(mutations['timedLicenses:revoke']).not.toHaveBeenCalled();
    await user.click(within(dialog).getByRole('button', { name: 'revoke' }));

    await waitFor(() => expect(mutations['timedLicenses:revoke']).toHaveBeenCalledWith({ licenseId: 'lic_1' }));
  });
});
