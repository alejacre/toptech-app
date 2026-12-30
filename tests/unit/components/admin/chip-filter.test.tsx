import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { render } from '../../../utils/render';
import { ChipFilter } from '@/components/admin/chip-filter';

const option = (value: string) => ({ value, label: value });
const FIVE = ['all', 'a', 'b', 'c', 'd'].map(option);
const SIX = [...FIVE, option('e')];

function setWide(wide: boolean) {
  vi.spyOn(window, 'matchMedia').mockImplementation(
    (query: string) =>
      ({
        matches: wide,
        media: query,
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
        addListener: vi.fn(),
        removeListener: vi.fn(),
      }) as unknown as MediaQueryList,
  );
}

afterEach(() => vi.restoreAllMocks());

describe('ChipFilter', () => {
  it('wraps up to five options as chips, with no sheet', () => {
    setWide(false);
    render(<ChipFilter aria-label="Tool" sheetTitle="Filter" options={FIVE} value="all" onChange={vi.fn()} />);

    const group = screen.getByRole('radiogroup', { name: 'Tool' });
    expect(
      within(group)
        .getAllByRole('radio')
        .map((radio) => radio.textContent),
    ).toEqual(['all', 'a', 'b', 'c', 'd']);
    expect(screen.queryByRole('button', { name: /trigger/ })).not.toBeInTheDocument();
  });

  it('shows every option in one row from 640px', () => {
    setWide(true);
    render(<ChipFilter aria-label="Tool" sheetTitle="Filter" options={SIX} value="all" onChange={vi.fn()} />);

    expect(within(screen.getByRole('radiogroup', { name: 'Tool' })).getAllByRole('radio')).toHaveLength(6);
    expect(screen.queryByRole('button', { name: /trigger/ })).not.toBeInTheDocument();
  });

  it('keeps the quick chips on a phone and lists every option in a sheet', async () => {
    setWide(false);
    const user = userEvent.setup();
    const onChange = vi.fn();
    render(
      <ChipFilter
        aria-label="Tool"
        sheetTitle="Filter"
        options={SIX}
        quickValues={['all', 'a']}
        value="all"
        onChange={onChange}
      />,
    );

    const quick = screen.getByRole('radiogroup', { name: 'Tool' });
    expect(
      within(quick)
        .getAllByRole('radio')
        .map((radio) => radio.textContent),
    ).toEqual(['all', 'a']);

    await user.click(screen.getByRole('button', { name: /trigger/ }));
    const sheet = await screen.findByRole('dialog', { name: 'Filter' });
    const every = within(sheet).getByRole('radiogroup', { name: 'Tool' });
    expect(within(every).getAllByRole('radio')).toHaveLength(6);
    await user.click(within(every).getByRole('radio', { name: 'e' }));

    expect(onChange).toHaveBeenCalledWith('e');
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
  });

  it('adds the chosen option to the phone row when it is not a quick one', () => {
    setWide(false);
    render(
      <ChipFilter
        aria-label="Tool"
        sheetTitle="Filter"
        options={SIX}
        quickValues={['all', 'a']}
        value="e"
        onChange={vi.fn()}
      />,
    );

    const quick = screen.getByRole('radiogroup', { name: 'Tool' });
    expect(within(quick).getByRole('radio', { name: 'e' })).toHaveAttribute('aria-checked', 'true');
  });
});
