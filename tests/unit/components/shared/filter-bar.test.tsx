import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';

// Keys stand in for the copy; values are appended so a test can read them.
vi.mock('next-intl', () => ({
  useTranslations: () => (key: string, values?: Record<string, unknown>) =>
    values ? `${key}:${Object.values(values).join(',')}` : key,
}));

import { FilterBar } from '@/components/shared/filter-bar';

const items = [
  { id: 'all', label: 'Todas', count: 9 },
  { id: 'active', label: 'Activas', count: 6 },
  { id: 'saved', label: 'Guardadas', count: 3 },
  { id: 'interviewing', label: 'Entrevistas', count: 2 },
  { id: 'offer', label: 'Oferta', count: 1 },
  { id: 'rejected', label: 'Rechazadas', count: 0 },
];

function renderBar(activeId = 'all', onChange = vi.fn()) {
  const utils = render(
    <FilterBar
      items={items}
      activeId={activeId}
      onChange={onChange}
      quickIds={['active', 'interviewing', 'all']}
      sheetTitle="Filtrar candidaturas"
    />,
  );
  return { ...utils, onChange };
}

/** The phone row: the quick options plus the trigger that opens every option. */
function phoneRow() {
  return screen.getByTestId('filter-bar-compact');
}

describe('FilterBar', () => {
  it('shows only the quick options in the phone row', () => {
    renderBar();
    const tabs = within(phoneRow()).getAllByRole('tab');
    expect(tabs.map((tab) => tab.textContent)).toEqual(['Activas', 'Entrevistas', 'Todas']);
    expect(within(phoneRow()).getByRole('tab', { name: /Todas/ })).toHaveAttribute('aria-selected', 'true');
  });

  it('keeps the full row of options for wider screens', () => {
    renderBar();
    const wide = screen.getByTestId('filter-bar-wide');
    expect(within(wide).getAllByRole('tab')).toHaveLength(items.length);
    expect(within(wide).getByRole('tab', { name: /Oferta/ })).toHaveTextContent(/^Oferta$/);
    expect(within(wide).getByRole('tab', { name: /Rechazadas/ })).toHaveTextContent(/^Rechazadas$/);
  });

  it('applies a quick option straight away', async () => {
    const user = userEvent.setup();
    const { onChange } = renderBar();
    await user.click(within(phoneRow()).getByRole('tab', { name: /Entrevistas/ }));
    expect(onChange).toHaveBeenCalledWith('interviewing');
  });

  it('opens a dialog listing every option from a trigger that reports its state', async () => {
    const user = userEvent.setup();
    renderBar();
    const trigger = within(phoneRow()).getByRole('button', { name: 'trigger' });
    expect(trigger).toHaveAttribute('aria-expanded', 'false');

    await user.click(trigger);
    expect(trigger).toHaveAttribute('aria-expanded', 'true');
    const dialog = screen.getByRole('dialog', { name: 'Filtrar candidaturas' });
    const options = within(dialog).getAllByRole('radio');
    expect(options).toHaveLength(items.length);
    expect(within(dialog).getByRole('radio', { name: /Todas/ })).toBeChecked();
    expect(within(dialog).getByRole('button', { name: 'close' })).toBeInTheDocument();
  });

  it('applies the option picked in the sheet only on confirm, naming the result count', async () => {
    const user = userEvent.setup();
    const { onChange } = renderBar();
    await user.click(within(phoneRow()).getByRole('button', { name: 'trigger' }));
    const dialog = screen.getByRole('dialog');

    await user.click(within(dialog).getByRole('radio', { name: /Oferta/ }));
    expect(onChange).not.toHaveBeenCalled();
    await user.click(within(dialog).getByRole('button', { name: 'showResults:1' }));

    expect(onChange).toHaveBeenCalledWith('offer');
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('discards the pending choice when closed with Escape and returns focus to the trigger', async () => {
    const user = userEvent.setup();
    const { onChange } = renderBar();
    const trigger = within(phoneRow()).getByRole('button', { name: 'trigger' });
    await user.click(trigger);
    await user.click(within(screen.getByRole('dialog')).getByRole('radio', { name: /Oferta/ }));

    await user.keyboard('{Escape}');
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(onChange).not.toHaveBeenCalled();
    expect(trigger).toHaveFocus();
    expect(trigger).toHaveAttribute('aria-expanded', 'false');

    // Reopening starts from the applied filter, not the discarded one.
    await user.click(trigger);
    expect(within(screen.getByRole('dialog')).getByRole('radio', { name: /Todas/ })).toBeChecked();
  });

  it('keeps an active sheet-only filter visible, with a way back to the default', async () => {
    const user = userEvent.setup();
    const { onChange } = renderBar('offer');
    const row = phoneRow();
    expect(within(row).queryByRole('tab', { selected: true })).not.toBeInTheDocument();
    expect(within(row).getByText('current:Oferta')).toBeInTheDocument();

    await user.click(within(row).getByRole('button', { name: 'clear' }));
    expect(onChange).toHaveBeenCalledWith('all');
  });

  it('shows no extra label when the active filter is a quick option', () => {
    renderBar('interviewing');
    expect(within(phoneRow()).queryByText(/^current:/)).not.toBeInTheDocument();
    expect(within(phoneRow()).getByRole('tab', { name: /Entrevistas/ })).toHaveAttribute('aria-selected', 'true');
  });
});
