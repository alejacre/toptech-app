import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { render } from '../../../utils/render';
import { Table, TableBody, TableCell, TableFooter, TableRow } from '@/components/ui/table';

function renderRow(onOpen: () => void) {
  render(
    <Table>
      <TableBody>
        <TableRow onOpen={onOpen}>
          <TableCell>Ana</TableCell>
          <TableCell>
            <button type="button">Inner action</button>
            <select aria-label="Status" defaultValue="new">
              <option value="new">New</option>
              <option value="won">Won</option>
            </select>
          </TableCell>
        </TableRow>
      </TableBody>
    </Table>,
  );
}

describe('TableRow onOpen', () => {
  it('opens the row from a click anywhere on it', async () => {
    const user = userEvent.setup();
    const onOpen = vi.fn();
    renderRow(onOpen);

    await user.click(screen.getByText('Ana'));

    expect(onOpen).toHaveBeenCalledTimes(1);
  });

  it('leaves clicks on the controls inside the row to those controls', async () => {
    const user = userEvent.setup();
    const onOpen = vi.fn();
    renderRow(onOpen);

    await user.click(screen.getByRole('button', { name: 'Inner action' }));
    await user.selectOptions(screen.getByRole('combobox', { name: 'Status' }), 'won');

    expect(onOpen).not.toHaveBeenCalled();
  });
});

describe('TableFooter', () => {
  it('renders the totals in the table foot', () => {
    render(
      <Table>
        <TableFooter>
          <TableRow>
            <TableCell>Total</TableCell>
          </TableRow>
        </TableFooter>
      </Table>,
    );

    expect(screen.getByText('Total').closest('tfoot')).not.toBeNull();
  });
});
