import { act, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const { convexQuery, mockUseQuery, client } = vi.hoisted(() => {
  const query = vi.fn();
  // useConvex returns one stable client, like the real provider.
  return { convexQuery: query, mockUseQuery: vi.fn(), client: { query } };
});
vi.mock('convex/react', () => ({
  useConvex: () => client,
  useQuery: mockUseQuery,
}));
vi.mock('next-intl', () => ({
  useLocale: () => 'es',
  useTranslations: () => (key: string, params?: Record<string, unknown>) =>
    params ? `${key}(${Object.values(params).join(',')})` : key,
}));
import { DiagnosticFunnelPanel } from '@/components/admin/diagnostic-funnel-panel';

const FUNNEL = {
  days: 30,
  totals: { started: 46, completed: 23, leads: 11, paid: 2 },
  sources: [
    { source: 'linkedin', started: 30, completed: 15, leads: 8, paid: 2 },
    { source: '(direct)', started: 10, completed: 5, leads: 2, paid: 0 },
    { source: '(referral: instagram.com)', started: 4, completed: 2, leads: 0, paid: 0 },
    { source: '(other)', started: 2, completed: 1, leads: 1, paid: 0 },
    { source: 'newsletter', started: 0, completed: 0, leads: 3, paid: 0 },
  ],
  truncated: false,
};

beforeEach(() => {
  convexQuery.mockReset();
  convexQuery.mockResolvedValue(FUNNEL);
});

const cells = (row: HTMLElement) =>
  within(row)
    .getAllByRole('cell')
    .map((cell) => cell.textContent?.trim());

describe('DiagnosticFunnelPanel', () => {
  it('says the counts are partial only when the counter read hit its bound', async () => {
    convexQuery.mockResolvedValue({ ...FUNNEL, truncated: true });
    render(<DiagnosticFunnelPanel />);
    expect(await screen.findByText('funnel.truncated')).toHaveAttribute('role', 'note');
  });

  it('shows no partial-count note for a complete report', async () => {
    render(<DiagnosticFunnelPanel />);
    await screen.findByRole('table');
    expect(screen.queryByRole('note')).toBeNull();
  });

  it('shows each stage per source with the conversion from the previous stage', async () => {
    render(<DiagnosticFunnelPanel />);

    const table = await screen.findByRole('table', { name: 'funnel.title' });
    const [, linkedin, direct, referral, other, newsletter, total] = within(table).getAllByRole('row');
    // The total closes the table, in its foot, below the sources.
    expect(total.closest('tfoot')).not.toBeNull();
    expect(cells(total)).toEqual(['funnel.total', '46', '23 50%', '11 48%', '2 18%']);
    expect(linkedin).toHaveTextContent('linkedin');
    expect(direct).toHaveTextContent('funnel.direct');
    // Synthetic sources read as words, like the lead sheet shows them.
    expect(referral).toHaveTextContent('funnel.referral(instagram.com)');
    expect(other).toHaveTextContent('funnel.other');
    // No base: a zero stays a bare zero and a count without a base shows an em dash.
    expect(cells(newsletter)).toEqual(['newsletter', '0', '0', '3 —', '0 0%']);
  });

  it('shows one line instead of a table of zeros when the period has no data', async () => {
    convexQuery.mockResolvedValue({
      ...FUNNEL,
      totals: { started: 0, completed: 0, leads: 0, paid: 0 },
      sources: [],
    });
    render(<DiagnosticFunnelPanel />);
    expect(await screen.findByText('funnel.empty')).toBeInTheDocument();
    expect(screen.queryByRole('table')).not.toBeInTheDocument();
  });

  it('changes the window from a 7/30/90 control in the header, like the dashboard', async () => {
    const user = userEvent.setup();
    render(<DiagnosticFunnelPanel />);
    await screen.findByRole('table', { name: 'funnel.title' });
    expect(screen.queryByRole('combobox')).not.toBeInTheDocument();
    const windows = screen.getByRole('radiogroup', { name: 'funnel.window' });
    expect(
      within(windows)
        .getAllByRole('radio')
        .map((radio) => radio.textContent),
    ).toEqual(['funnel.days(7)', 'funnel.days(30)', 'funnel.days(90)']);
    expect(within(windows).getAllByRole('radio')[1]).toHaveAttribute('aria-checked', 'true');

    await user.click(within(windows).getAllByRole('radio')[0]);
    await screen.findByRole('table', { name: 'funnel.title' });
    expect(convexQuery).toHaveBeenLastCalledWith(expect.anything(), { days: 7 });
  });

  it('loads on mount and once per period, never as a live query', async () => {
    const user = userEvent.setup();
    render(<DiagnosticFunnelPanel />);
    await screen.findByRole('table', { name: 'funnel.title' });
    expect(convexQuery).toHaveBeenCalledTimes(1);
    expect(convexQuery).toHaveBeenLastCalledWith(expect.anything(), { days: 30 });

    await user.click(screen.getByRole('radio', { name: 'funnel.days(90)' }));
    await screen.findByRole('table', { name: 'funnel.title' });
    expect(convexQuery).toHaveBeenCalledTimes(2);
    expect(convexQuery).toHaveBeenLastCalledWith(expect.anything(), { days: 90 });
    expect(mockUseQuery).not.toHaveBeenCalled();
  });

  it('ignores a slower answer for a period that is no longer selected', async () => {
    const user = userEvent.setup();
    let resolveSlow: (value: typeof FUNNEL) => void = () => {};
    convexQuery.mockReturnValueOnce(new Promise((resolve) => (resolveSlow = resolve)));
    convexQuery.mockResolvedValueOnce({ ...FUNNEL, totals: { ...FUNNEL.totals, started: 99 } });
    render(<DiagnosticFunnelPanel />);

    await user.click(screen.getByRole('radio', { name: 'funnel.days(7)' }));
    await screen.findByRole('table', { name: 'funnel.title' });
    await act(async () => resolveSlow(FUNNEL));
    const total = within(screen.getByRole('table', { name: 'funnel.title' }))
      .getAllByRole('row')
      .at(-1)!;
    expect(cells(total)[1]).toBe('99');
    expect(screen.queryByRole('status', { name: 'loading' })).not.toBeInTheDocument();
  });

  it('says it is loading', () => {
    convexQuery.mockReturnValue(new Promise(() => {}));
    render(<DiagnosticFunnelPanel />);
    expect(screen.getByRole('status', { name: 'loading' })).toBeInTheDocument();
  });

  it('keeps a failed load inside the card and recovers on retry', async () => {
    const user = userEvent.setup();
    convexQuery.mockRejectedValueOnce(new Error('boom'));
    render(<DiagnosticFunnelPanel />);

    expect(await screen.findByRole('alert')).toHaveTextContent('funnel.error');
    expect(screen.queryByRole('table')).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'funnel.retry' }));
    expect(await screen.findByRole('table', { name: 'funnel.title' })).toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });
});
