import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { hydrateRoot } from 'react-dom/client';
import { renderToString } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// Keys stand in for the copy; values are appended so a test can read them.
vi.mock('next-intl', () => ({
  useTranslations: () => (key: string, values?: Record<string, unknown>) =>
    values ? `${key}:${Object.values(values).join(',')}` : key,
}));

import { FilterFields } from '@/components/shared/filter-fields';

const originalMatchMedia = window.matchMedia;
const PHONE_QUERY = '(width < 40rem)';

/** A viewport whose width the test can change, firing `change` like a rotation does. */
let viewport = { phone: false, listeners: new Set<() => void>() };

function setViewport(phone: boolean) {
  viewport = { phone, listeners: new Set() };
  window.matchMedia = vi.fn().mockImplementation((query: string) => ({
    get matches() {
      return viewport.phone && query === PHONE_QUERY;
    },
    media: query,
    onchange: null,
    addListener: vi.fn(),
    removeListener: vi.fn(),
    addEventListener: (_: string, listener: () => void) => viewport.listeners.add(listener),
    removeEventListener: (_: string, listener: () => void) => viewport.listeners.delete(listener),
    dispatchEvent: vi.fn(),
  })) as unknown as typeof window.matchMedia;
}

function rotate(phone: boolean) {
  act(() => {
    viewport.phone = phone;
    viewport.listeners.forEach((listener) => listener());
  });
}

function fields({ activeCount = 0, onClear = vi.fn() as () => void } = {}) {
  return (
    <FilterFields sheetTitle="Filtrar leads" activeCount={activeCount} resultCount={4} onClear={onClear}>
      <label>
        Segmento
        <select id="segment" defaultValue="">
          <option value="">Todos</option>
          <option value="A">A</option>
        </select>
      </label>
    </FilterFields>
  );
}

function renderFields(options: { activeCount?: number; onClear?: () => void } = {}) {
  const onClear = options.onClear ?? vi.fn();
  render(fields({ ...options, onClear }));
  return { onClear };
}

function phoneRow() {
  return screen.getByTestId('filter-fields-compact');
}

beforeEach(() => setViewport(false));
afterEach(() => {
  window.matchMedia = originalMatchMedia;
});

describe('FilterFields', () => {
  it('shows the fields once, in a row, from 640px', () => {
    renderFields();

    expect(within(screen.getByTestId('filter-fields-wide')).getByRole('combobox', { name: 'Segmento' })).toBeVisible();
    expect(screen.getAllByRole('combobox')).toHaveLength(1);
    expect(screen.queryByTestId('filter-fields-compact')).not.toBeInTheDocument();
  });

  it('lets CSS pick the layout before hydration, with each field in the markup once', () => {
    setViewport(true);

    const html = renderToString(fields());
    const container = document.createElement('div');
    container.innerHTML = html;

    expect(container.querySelector('[data-testid="filter-fields-wide"]')).toHaveClass('max-sm:hidden');
    expect(container.querySelector('[data-testid="filter-fields-compact"]')).toHaveClass('sm:hidden');
    expect(container.querySelectorAll('#segment')).toHaveLength(1);
  });

  it('hydrates without a mismatch and then keeps only the phone layout', async () => {
    setViewport(true);
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
    const container = document.createElement('div');
    container.innerHTML = renderToString(fields());
    document.body.appendChild(container);

    const root = await act(async () => hydrateRoot(container, fields()));

    expect(container.querySelector('[data-testid="filter-fields-wide"]')).toBeNull();
    expect(container.querySelector('[data-testid="filter-fields-compact"]')).not.toBeNull();
    expect(errors).not.toHaveBeenCalled();
    act(() => root.unmount());
    container.remove();
    errors.mockRestore();
  });

  describe('on phones', () => {
    beforeEach(() => setViewport(true));

    it('keeps the fields out of the page until the sheet opens', () => {
      renderFields();

      expect(screen.queryByTestId('filter-fields-wide')).not.toBeInTheDocument();
      expect(screen.queryByRole('combobox')).not.toBeInTheDocument();
    });

    it('opens every field once in a bottom sheet and closes it with the results button', async () => {
      const user = userEvent.setup();
      renderFields();

      await user.click(within(phoneRow()).getByRole('button', { name: /trigger/ }));

      const sheet = await screen.findByRole('dialog', { name: 'Filtrar leads' });
      expect(within(sheet).getByRole('combobox', { name: 'Segmento' })).toBeInTheDocument();
      expect(screen.getAllByRole('combobox', { hidden: true })).toHaveLength(1);

      await user.click(within(sheet).getByRole('button', { name: 'showResults:4' }));
      await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    });

    it('does not reopen the sheet after rotating to a wide screen and back', async () => {
      const user = userEvent.setup();
      renderFields();

      await user.click(within(phoneRow()).getByRole('button', { name: /trigger/ }));
      await screen.findByRole('dialog');

      rotate(false);
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
      expect(screen.getAllByRole('combobox')).toHaveLength(1);

      rotate(true);
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
      expect(within(phoneRow()).getByRole('button', { name: /trigger/ })).toBeInTheDocument();
    });

    it('closes the sheet with Escape', async () => {
      const user = userEvent.setup();
      renderFields();

      await user.click(within(phoneRow()).getByRole('button', { name: /trigger/ }));
      await screen.findByRole('dialog');
      await user.keyboard('{Escape}');

      await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    });

    it('counts the active filters on the trigger and clears them', async () => {
      const user = userEvent.setup();
      const { onClear } = renderFields({ activeCount: 2 });

      expect(within(phoneRow()).getByRole('button', { name: 'trigger 2' })).toBeInTheDocument();
      await user.click(within(phoneRow()).getByRole('button', { name: 'clearAll' }));

      expect(onClear).toHaveBeenCalledOnce();
    });

    it('offers no clear action while no filter is active', () => {
      renderFields();

      expect(within(phoneRow()).queryByRole('button', { name: 'clearAll' })).not.toBeInTheDocument();
    });
  });
});
