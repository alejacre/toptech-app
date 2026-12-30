import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { mockUseMutation, mockUseQuery } from '../../../mocks/convex';
import { render } from '../../../utils/render';
import { AdminOrganizationsManager } from '@/components/admin/organizations-manager';

const createOrganization = vi.fn();

const existingOrganization = {
  id: 'organization_1',
  name: 'Existing Academy',
  slug: 'existing-academy',
  status: 'active',
  owner: {
    userId: 'owner_1',
    email: 'owner@example.com',
    name: 'Owner Name',
  },
  createdBy: {
    userId: 'admin_1',
    email: 'admin@example.com',
  },
  activeMemberCount: 4,
  activeMemberCountTruncated: false,
  cohortCount: 2,
  cohortCountTruncated: false,
  createdAt: Date.UTC(2026, 7, 23),
  updatedAt: Date.UTC(2026, 7, 23),
};

beforeEach(() => {
  createOrganization.mockReset().mockResolvedValue({ organizationId: 'organization_2' });
  mockUseMutation.mockReturnValue(createOrganization);
  mockUseQuery.mockReturnValue([existingOrganization]);
});

describe('AdminOrganizationsManager', () => {
  it('leads with the list and keeps the create form closed until asked for', () => {
    render(<AdminOrganizationsManager />);

    expect(screen.getByRole('heading', { name: 'sections.users' })).toBeInTheDocument();
    expect(screen.getByText('Existing Academy')).toBeInTheDocument();
    // In the owner column and in the phone sub-line under the name.
    expect(screen.getAllByText('owner@example.com')).toHaveLength(2);
    expect(screen.getByText('4')).toBeInTheDocument();
    expect(screen.getByText('2')).toBeInTheDocument();
    expect(screen.queryByLabelText('fields.name')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'create.title' })).toBeInTheDocument();
  });

  it('keeps owner, members, cohorts and date readable on a phone without the hidden columns', () => {
    render(<AdminOrganizationsManager />);

    const [, row] = screen.getAllByRole('row');
    const phoneCells = within(row)
      .getAllByRole('cell')
      .filter((cell) => !cell.className.includes('hidden'));
    expect(phoneCells).toHaveLength(1);
    const [organization] = phoneCells;
    expect(organization).toHaveTextContent('owner@example.com');
    expect(organization).toHaveTextContent(/columns\.members: 4.*columns\.cohorts: 2/);
  });

  it('flags only the organizations that are not active', () => {
    mockUseQuery.mockReturnValue([
      { ...existingOrganization, id: 'o1', name: 'Live', status: 'active' },
      { ...existingOrganization, id: 'o2', name: 'Old', status: 'archived' },
    ]);
    render(<AdminOrganizationsManager />);

    expect(screen.getByText('values.archived')).toBeInTheDocument();
    expect(screen.queryByText('values.active')).not.toBeInTheDocument();
  });

  it('creates from the sheet with the slug inferred from the name', async () => {
    const user = userEvent.setup();
    render(<AdminOrganizationsManager />);

    await user.click(screen.getByRole('button', { name: 'create.title' }));
    await user.type(screen.getByLabelText('fields.name'), 'Universidad Técnica');
    expect(screen.getByLabelText('fields.slug')).toHaveValue('universidad-tecnica');
    await user.type(screen.getByLabelText('fields.ownerEmail'), 'owner@example.com');
    await user.click(screen.getByRole('button', { name: 'create.submit' }));

    await waitFor(() =>
      expect(createOrganization).toHaveBeenCalledWith({
        name: 'Universidad Técnica',
        slug: 'universidad-tecnica',
        ownerEmail: 'owner@example.com',
      }),
    );
    await waitFor(() => expect(screen.queryByLabelText('fields.name')).not.toBeInTheDocument());
    expect(screen.getByRole('status')).toHaveTextContent('feedback.created');
  });

  it('keeps an edited slug when the name changes and shows server errors in the sheet', async () => {
    createOrganization.mockRejectedValueOnce(new Error('Organization slug already exists'));
    const user = userEvent.setup();
    render(<AdminOrganizationsManager />);

    await user.click(screen.getByRole('button', { name: 'create.title' }));
    await user.type(screen.getByLabelText('fields.slug'), 'mine');
    await user.type(screen.getByLabelText('fields.name'), 'Another Name');
    expect(screen.getByLabelText('fields.slug')).toHaveValue('mine');
    await user.type(screen.getByLabelText('fields.ownerEmail'), 'owner@example.com');
    await user.click(screen.getByRole('button', { name: 'create.submit' }));

    expect(await screen.findByText('errors.slugExists')).toBeInTheDocument();
    expect(screen.getByLabelText('fields.name')).toHaveValue('Another Name');
  });

  it('filters the table locally while keeping the Convex query arguments static', async () => {
    const user = userEvent.setup();
    render(<AdminOrganizationsManager />);

    await user.type(screen.getByLabelText('list.search'), 'missing');

    expect(screen.queryByText('Existing Academy')).not.toBeInTheDocument();
    expect(screen.getByText('list.noResults')).toBeInTheDocument();
    expect(mockUseQuery.mock.calls.every(([, args]) => JSON.stringify(args) === '{"limit":100}')).toBe(true);
  });
});
