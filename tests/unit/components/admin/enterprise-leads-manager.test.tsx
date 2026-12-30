import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { getFunctionName } from 'convex/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { mockUseMutation, mockUseQuery } from '../../../mocks/convex';
import { render } from '../../../utils/render';
import { AdminEnterpriseLeadsManager } from '@/components/admin/enterprise-leads-manager';

const mutations = {
  'enterpriseLeads:updateStatus': vi.fn(),
  'enterpriseLeads:deleteLead': vi.fn(),
};

const LEADS = [
  {
    _id: 'lead_1',
    companyName: 'Acme Corp',
    contactName: 'Jane Doe',
    email: 'jane@acme.example',
    teamSize: '10-50',
    message: 'We want TopTech for 30 people',
    status: 'new',
    createdAt: Date.UTC(2026, 7, 23, 12),
  },
  {
    _id: 'lead_2',
    companyName: 'Globex',
    contactName: 'Hank',
    email: 'hank@globex.example',
    teamSize: '50+',
    status: 'contacted',
    createdAt: Date.UTC(2026, 7, 20, 12),
  },
];

async function openDetails(user: ReturnType<typeof userEvent.setup>, index = 0): Promise<HTMLElement> {
  await user.click(screen.getAllByRole('button', { name: 'actions.details' })[index]);
  return screen.findByRole('dialog', { name: LEADS[index].companyName });
}

beforeEach(() => {
  for (const mutation of Object.values(mutations)) mutation.mockReset().mockResolvedValue(undefined);
  // Route each Convex mutation reference to its own spy so the contract of every call can be asserted.
  const resolveMutation = (ref: unknown) =>
    mutations[getFunctionName(ref as never) as keyof typeof mutations] ?? vi.fn();
  mockUseMutation.mockImplementation(
    resolveMutation as unknown as Parameters<typeof mockUseMutation.mockImplementation>[0],
  );
  mockUseQuery.mockReturnValue(LEADS);
});

describe('AdminEnterpriseLeadsManager', () => {
  it('renders headers, and status options through admin.enterprise and formats dates with the active locale', () => {
    render(<AdminEnterpriseLeadsManager />);

    expect(screen.getByRole('heading', { level: 1, name: 'sections.leads' })).toBeInTheDocument();
    const headers = screen.getAllByRole('columnheader').map((header) => header.textContent);
    expect(headers).toEqual(['columns.company', 'columns.teamSize', 'columns.date', 'columns.status', '']);
    // es locale (mocked useLocale) renders day/month/year, never the hardcoded 'es-ES' path or an English order.
    expect(screen.getAllByText('23/8/2026').length).toBeGreaterThan(0);

    const [select] = screen.getAllByRole('combobox', { name: 'aria.status' });
    expect(
      within(select)
        .getAllByRole('option')
        .map((o) => o.textContent),
    ).toEqual(['status.new', 'status.contacted', 'status.closed']);
    expect(screen.queryByText(/Nuevo|Contactado|Cerrado|Empresa/)).not.toBeInTheDocument();
  });

  it('shows the translated empty and loading states', () => {
    mockUseQuery.mockReturnValue([]);
    const { unmount } = render(<AdminEnterpriseLeadsManager />);
    expect(screen.getByText('empty')).toBeInTheDocument();
    // One outline action, to the public page where companies leave their details.
    expect(screen.getByRole('link', { name: 'emptyAction' })).toHaveAttribute('href', '/enterprise');
    unmount();

    mockUseQuery.mockReturnValue(undefined);
    render(<AdminEnterpriseLeadsManager />);
    expect(screen.getByRole('status', { name: 'loading' })).toBeInTheDocument();
  });

  it('filters by status with one click', async () => {
    const user = userEvent.setup();
    render(<AdminEnterpriseLeadsManager />);
    const chips = within(screen.getByRole('radiogroup', { name: 'filters.sheetTitle' }));

    await user.click(chips.getByRole('radio', { name: /status\.contacted/ }));
    expect(screen.queryByText('Acme Corp')).not.toBeInTheDocument();
    expect(screen.getByText('Globex')).toBeInTheDocument();
    await user.click(chips.getByRole('radio', { name: /filters\.all/ }));
    expect(screen.getByText('Acme Corp')).toBeInTheDocument();
  });

  it('shows the message the company left in its details', async () => {
    const user = userEvent.setup();
    render(<AdminEnterpriseLeadsManager />);

    const details = await openDetails(user);
    expect(within(details).getByText('We want TopTech for 30 people')).toBeInTheDocument();
    expect(within(details).getByRole('link', { name: 'jane@acme.example' })).toHaveAttribute(
      'href',
      'mailto:jane@acme.example',
    );
  });

  it('keeps status and details in columns that stay visible on a phone', () => {
    render(<AdminEnterpriseLeadsManager />);

    const [, row] = screen.getAllByRole('row');
    const cells = within(row).getAllByRole('cell');
    const phoneCells = cells.filter((cell) => !cell.className.includes('hidden'));
    expect(phoneCells).toHaveLength(3);
    expect(within(phoneCells[0]).getByText('Acme Corp')).toBeInTheDocument();
    expect(within(phoneCells[0]).getByText('jane@acme.example', { exact: false })).toBeInTheDocument();
    expect(within(phoneCells[1]).getByRole('combobox', { name: 'aria.status' })).toBeInTheDocument();
    expect(within(phoneCells[2]).getByRole('button', { name: 'actions.details' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'actions.delete' })).not.toBeInTheDocument();
  });

  it('updates the lead status with the server-owned id and status contract', async () => {
    const user = userEvent.setup();
    render(<AdminEnterpriseLeadsManager />);

    await user.selectOptions(screen.getAllByRole('combobox', { name: 'aria.status' })[0], 'contacted');

    await waitFor(() =>
      expect(mutations['enterpriseLeads:updateStatus']).toHaveBeenCalledWith({ id: 'lead_1', status: 'contacted' }),
    );
  });

  it('requires confirmation before deleting a lead from its details, then closes them', async () => {
    const user = userEvent.setup();
    render(<AdminEnterpriseLeadsManager />);

    const details = await openDetails(user);
    await user.click(within(details).getByRole('button', { name: 'actions.delete' }));
    const dialog = await screen.findByRole('dialog', { name: 'confirmDelete.title' });
    expect(mutations['enterpriseLeads:deleteLead']).not.toHaveBeenCalled();

    await user.click(within(dialog).getByRole('button', { name: 'confirm' }));

    await waitFor(() => expect(mutations['enterpriseLeads:deleteLead']).toHaveBeenCalledWith({ id: 'lead_1' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
  });

  it('reports a failed status change instead of only logging it', async () => {
    const user = userEvent.setup();
    mutations['enterpriseLeads:updateStatus'].mockRejectedValueOnce(new Error('boom'));
    render(<AdminEnterpriseLeadsManager />);

    await user.selectOptions(screen.getAllByRole('combobox', { name: 'aria.status' })[0], 'closed');

    expect(await screen.findByRole('alert')).toHaveTextContent('errors.update');
  });

  it('keeps the delete dialog open with an error when the delete fails', async () => {
    const user = userEvent.setup();
    mutations['enterpriseLeads:deleteLead'].mockRejectedValueOnce(new Error('boom'));
    render(<AdminEnterpriseLeadsManager />);

    const details = await openDetails(user);
    await user.click(within(details).getByRole('button', { name: 'actions.delete' }));
    const dialog = await screen.findByRole('dialog', { name: 'confirmDelete.title' });
    await user.click(within(dialog).getByRole('button', { name: 'confirm' }));

    expect(await within(dialog).findByRole('alert')).toHaveTextContent('errors.delete');
  });
});
