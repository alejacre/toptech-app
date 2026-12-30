import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { getFunctionName, type FunctionReference } from 'convex/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { mockUseMutation, mockUseQuery } from '../../../mocks/convex';
import { render } from '../../../utils/render';
import { StaffManager } from '@/components/admin/staff-manager';

const createStaff = vi.fn();
const updateStaff = vi.fn();
const removeStaff = vi.fn();

const visible = {
  _id: 'staff_1',
  quote: 'Laura changed how I present myself.',
  name: 'Ana Pérez',
  role: 'HR Manager',
  company: 'Acme',
  isActive: true,
};
const hidden = { _id: 'staff_2', quote: 'Hidden quote', name: 'Bea Ruiz', role: 'Analyst', isActive: false };

beforeEach(() => {
  for (const fn of [createStaff, updateStaff, removeStaff]) fn.mockReset().mockResolvedValue(undefined);
  const byName: Record<string, typeof createStaff> = {
    'staff:create': createStaff,
    'staff:update': updateStaff,
    'staff:remove': removeStaff,
  };
  mockUseMutation.mockImplementation(((ref: FunctionReference<'mutation'>) => byName[getFunctionName(ref)]) as never);
  mockUseQuery.mockReturnValue([visible, hidden]);
});

describe('StaffManager', () => {
  it('leads with the list and keeps the form closed until asked for', () => {
    render(<StaffManager />);

    expect(screen.getByText(/Laura changed how I present myself/)).toBeInTheDocument();
    for (const fact of ['Ana Pérez', 'HR Manager', 'Acme']) expect(screen.getByText(fact)).toBeInTheDocument();
    expect(screen.queryByLabelText('form.quote')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'addButton' })).toBeInTheDocument();
  });

  it('marks hidden testimonials and toggles visibility from the row menu', async () => {
    const user = userEvent.setup();
    render(<StaffManager />);

    const hiddenRow = screen.getByText('Bea Ruiz').closest('li')!;
    expect(within(hiddenRow).getByText('list.hidden')).toBeInTheDocument();
    await user.click(within(hiddenRow).getByRole('button', { name: 'list.actions' }));
    await user.click(await screen.findByRole('menuitem', { name: 'list.show' }));

    expect(updateStaff).toHaveBeenCalledWith({ id: 'staff_2', isActive: true });
  });

  it('adds a testimonial from the sheet, visible by default', async () => {
    const user = userEvent.setup();
    render(<StaffManager />);

    await user.click(screen.getByRole('button', { name: 'addButton' }));
    await user.type(screen.getByLabelText('form.quote'), 'Great coach');
    await user.type(screen.getByLabelText('form.name'), 'Carla');
    await user.type(screen.getByLabelText('form.role'), 'CTO');
    await user.click(screen.getByRole('button', { name: 'form.add' }));

    await waitFor(() =>
      expect(createStaff).toHaveBeenCalledWith({
        quote: 'Great coach',
        name: 'Carla',
        role: 'CTO',
        company: undefined,
        image: undefined,
        isActive: true,
      }),
    );
    await waitFor(() => expect(screen.queryByLabelText('form.quote')).not.toBeInTheDocument());
    expect(screen.getByRole('status')).toHaveTextContent('feedback.added');
  });

  it('saves a relative image path, typed in a URL keyboard', async () => {
    const user = userEvent.setup();
    render(<StaffManager />);

    await user.click(screen.getByRole('button', { name: 'addButton' }));
    const image = screen.getByLabelText('form.image');
    expect(image).toHaveAttribute('type', 'text');
    expect(image).toHaveAttribute('inputmode', 'url');
    await user.type(screen.getByLabelText('form.quote'), 'Great coach');
    await user.type(screen.getByLabelText('form.name'), 'Carla');
    await user.type(screen.getByLabelText('form.role'), 'CTO');
    await user.type(image, '/images/staff/carla.webp');
    await user.click(screen.getByRole('button', { name: 'form.add' }));

    await waitFor(() =>
      expect(createStaff).toHaveBeenCalledWith(expect.objectContaining({ image: '/images/staff/carla.webp' })),
    );
  });

  it('edits from the row menu without changing its visibility', async () => {
    const user = userEvent.setup();
    render(<StaffManager />);

    const hiddenRow = screen.getByText('Bea Ruiz').closest('li')!;
    await user.click(within(hiddenRow).getByRole('button', { name: 'list.actions' }));
    await user.click(await screen.findByRole('menuitem', { name: 'list.edit' }));

    const role = screen.getByLabelText('form.role');
    expect(role).toHaveValue('Analyst');
    await user.clear(role);
    await user.type(role, 'Lead');
    await user.click(screen.getByRole('button', { name: 'form.save' }));

    await waitFor(() =>
      expect(updateStaff).toHaveBeenCalledWith(
        expect.objectContaining({ id: 'staff_2', role: 'Lead', name: 'Bea Ruiz' }),
      ),
    );
    expect(updateStaff.mock.calls[0][0]).not.toHaveProperty('isActive');
  });

  it('clears the company when it is emptied in an edit', async () => {
    const user = userEvent.setup();
    render(<StaffManager />);

    const row = screen.getByText('Ana Pérez').closest('li')!;
    await user.click(within(row).getByRole('button', { name: 'list.actions' }));
    await user.click(await screen.findByRole('menuitem', { name: 'list.edit' }));
    await user.clear(screen.getByLabelText('form.company'));
    await user.click(screen.getByRole('button', { name: 'form.save' }));

    await waitFor(() =>
      expect(updateStaff).toHaveBeenCalledWith(expect.objectContaining({ id: 'staff_1', company: null, image: null })),
    );
  });

  it('deletes from the row menu after confirming', async () => {
    const user = userEvent.setup();
    render(<StaffManager />);

    const row = screen.getByText('Ana Pérez').closest('li')!;
    await user.click(within(row).getByRole('button', { name: 'list.actions' }));
    await user.click(await screen.findByRole('menuitem', { name: 'list.delete' }));
    await user.click(await screen.findByRole('button', { name: /confirm/i }));

    await waitFor(() => expect(removeStaff).toHaveBeenCalledWith({ id: 'staff_1' }));
  });
});
