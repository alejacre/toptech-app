import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { AccountDataControlsView } from '../../../../src/app/[locale]/(app)/profile/_components/account-data-controls';

type Props = Parameters<typeof AccountDataControlsView>[0];

function renderView(overrides: Partial<Props> = {}) {
  const props: Props = {
    email: 'ana@example.com',
    onExport: vi.fn().mockResolvedValue(undefined),
    onDelete: vi.fn().mockResolvedValue({ ok: true }),
    ...overrides,
  };
  render(<AccountDataControlsView {...props} />);
  return props;
}

function openDeleteDialog() {
  fireEvent.click(screen.getByRole('button', { name: 'delete.button' }));
  return screen.getByLabelText('delete.confirmLabel');
}

describe('AccountDataControlsView', () => {
  it('downloads the export from the profile', async () => {
    const { onExport } = renderView();
    fireEvent.click(screen.getByRole('button', { name: 'export.button' }));
    await waitFor(() => expect(onExport).toHaveBeenCalledTimes(1));
  });

  it('keeps deletion disabled until the email or ELIMINAR is typed', async () => {
    const { onDelete } = renderView();
    const input = openDeleteDialog();
    const confirm = screen.getByRole('button', { name: 'delete.confirm' });

    expect(confirm).toBeDisabled();
    fireEvent.change(input, { target: { value: 'otra@example.com' } });
    expect(confirm).toBeDisabled();
    fireEvent.change(input, { target: { value: ' Ana@Example.com ' } });
    expect(confirm).toBeEnabled();
    fireEvent.change(input, { target: { value: 'eliminar' } });
    fireEvent.click(confirm);

    await waitFor(() => expect(onDelete).toHaveBeenCalledWith('eliminar'));
  });

  it('explains why an organization owner cannot delete yet', async () => {
    renderView({
      onDelete: vi
        .fn()
        .mockResolvedValue({ ok: false, code: 'ACCOUNT_DELETE_ORGANIZATION_OWNER', organizations: ['Escuela Norte'] }),
    });
    fireEvent.change(openDeleteDialog(), { target: { value: 'ELIMINAR' } });
    fireEvent.click(screen.getByRole('button', { name: 'delete.confirm' }));

    expect(await screen.findByRole('alert')).toHaveTextContent('delete.errors.owner');
  });
});
