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
import { CampaignsPanel } from '@/components/admin/campaigns-panel';

vi.mock('next-intl', () => ({
  useLocale: () => 'es',
  useTranslations: () => (key: string, params?: Record<string, unknown>) =>
    params ? `${key}(${Object.values(params).join(',')})` : key,
}));

const LINK_PATHS = ['/', '/pricing'] as const;

const STATS = {
  period: { days: 30, startAt: 0, endAt: 1 },
  totals: { signups: 21, tagged: 9, attributed: 11, onboarded: 10, paid: 2 },
  campaigns: [
    { source: 'linkedin', medium: 'social', campaign: 'post1', signups: 4, onboarded: 2, paid: 1 },
    { source: 'linkedin', medium: null, campaign: null, signups: 2, onboarded: 1, paid: 0 },
    { source: 'instagram', medium: 'paid', campaign: 'reel', signups: 3, onboarded: 1, paid: 1 },
    { source: '(referral: google.com)', medium: null, campaign: null, signups: 1, onboarded: 0, paid: 0 },
    { source: '(no source)', medium: 'social', campaign: null, signups: 1, onboarded: 0, paid: 0 },
    { source: '(unattributed)', medium: null, campaign: null, signups: 10, onboarded: 6, paid: 0 },
  ],
  truncated: false,
};

beforeEach(() => {
  convexQuery.mockReset();
  convexQuery.mockResolvedValue(STATS);
});

const cells = (row: HTMLElement) =>
  within(row)
    .getAllByRole('cell')
    .map((cell) => cell.textContent);

describe('CampaignsPanel', () => {
  it('says the counts are partial only when the report hit its read bound', async () => {
    convexQuery.mockResolvedValue({ ...STATS, truncated: true });
    render(<CampaignsPanel linkPaths={LINK_PATHS} />);
    expect(await screen.findByText('truncated')).toHaveAttribute('role', 'note');
  });

  it('shows no partial-count note for a complete report', async () => {
    render(<CampaignsPanel linkPaths={LINK_PATHS} />);
    await screen.findByRole('table', { name: 'title' });
    expect(screen.queryByRole('note')).toBeNull();
  });

  it('shows sources by signups with onboarded and paying users, then the unattributed row and a total', async () => {
    render(<CampaignsPanel linkPaths={LINK_PATHS} />);

    const table = await screen.findByRole('table', { name: 'title' });
    const header = within(table)
      .getAllByRole('columnheader')
      .map((cell) => cell.textContent);
    expect(header).toEqual(['source', 'signups', 'onboarded', 'paid']);

    const [body, footer] = [table.querySelector('tbody')!, table.querySelector('tfoot')!];
    const rows = within(body).getAllByRole('row');
    expect(cells(rows[0])).toEqual(['linkedin', '6', '3 50%', '1 17%']);
    expect(rows.map((row) => within(row).getAllByRole('cell')[0].textContent)).toEqual([
      'linkedin',
      'post1 (social)',
      'noCampaign',
      'instagram',
      // Ties on signups sort by the raw source text.
      'sourceLabel.noSource',
      'sourceLabel.referral(google.com)',
      'sourceLabel.unattributed',
    ]);
    const unattributed = rows.at(-1)!;
    expect(cells(unattributed)).toEqual(['sourceLabel.unattributed', '10', '6 60%', '0 0%']);
    expect(unattributed).toHaveClass('text-muted-foreground');

    // The total covers every signup, attributed or not.
    expect(cells(within(footer).getByRole('row'))).toEqual(['total', '21', '10 48%', '2 10%']);
  });

  it('keeps the shared table look: no per-page row height, padding or type size', async () => {
    render(<CampaignsPanel linkPaths={LINK_PATHS} />);
    const table = await screen.findByRole('table', { name: 'title' });
    expect(table.className).toBe('w-full caption-bottom text-sm');
    // TableCell's own h-13 px-3 py-2.5 is the only sizing a cell may carry.
    for (const cell of within(table).getAllByRole('cell')) {
      const sizing = cell.className.split(/\s+/).filter((name) => /^(sm:)?(h|p|px|py)-/.test(name));
      expect(sizing).toEqual(['h-13', 'px-3', 'py-2.5']);
    }
    for (const row of within(table).getAllByRole('row')) {
      expect(row.className).not.toMatch(/\bborder-((t|b)-)?0\b/);
    }
  });

  it('expands only the top source by default and toggles a source with its button', async () => {
    const user = userEvent.setup();
    render(<CampaignsPanel linkPaths={LINK_PATHS} />);

    const linkedin = await screen.findByRole('button', { name: 'linkedin' });
    const instagram = screen.getByRole('button', { name: 'instagram' });
    expect(linkedin).toHaveAttribute('aria-expanded', 'true');
    expect(instagram).toHaveAttribute('aria-expanded', 'false');
    expect(screen.queryByText('reel (paid)')).not.toBeInTheDocument();

    await user.click(instagram);
    expect(instagram).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByText('reel (paid)')).toBeInTheDocument();

    await user.click(linkedin);
    expect(screen.queryByText('post1 (social)')).not.toBeInTheDocument();
  });

  it('does not offer to expand a source without campaigns', async () => {
    render(<CampaignsPanel linkPaths={LINK_PATHS} />);
    await screen.findByRole('table', { name: 'title' });
    expect(screen.queryByRole('button', { name: 'sourceLabel.referral(google.com)' })).not.toBeInTheDocument();
  });

  it('loads on mount and once per period chip, never as a live query, with no refresh button', async () => {
    const user = userEvent.setup();
    render(<CampaignsPanel linkPaths={LINK_PATHS} />);
    await screen.findByRole('table', { name: 'title' });
    expect(convexQuery).toHaveBeenCalledTimes(1);
    expect(convexQuery).toHaveBeenLastCalledWith(expect.anything(), { days: 30 });
    expect(screen.getByRole('radio', { name: 'days(30)' })).toHaveAttribute('aria-checked', 'true');
    expect(screen.queryByRole('combobox', { name: 'window' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'refresh' })).not.toBeInTheDocument();

    await user.click(screen.getByRole('radio', { name: 'days(7)' }));
    await screen.findByRole('table', { name: 'title' });
    expect(convexQuery).toHaveBeenCalledTimes(2);
    expect(convexQuery).toHaveBeenLastCalledWith(expect.anything(), { days: 7 });
    expect(mockUseQuery).not.toHaveBeenCalled();
  });

  it('ignores a slower answer for a period that is no longer selected', async () => {
    const user = userEvent.setup();
    let resolveSlow: (value: typeof STATS) => void = () => {};
    convexQuery.mockReturnValueOnce(new Promise((resolve) => (resolveSlow = resolve)));
    convexQuery.mockResolvedValueOnce({ ...STATS, totals: { ...STATS.totals, signups: 99 } });
    render(<CampaignsPanel linkPaths={LINK_PATHS} />);

    await user.click(screen.getByRole('radio', { name: 'days(7)' }));
    const table = await screen.findByRole('table', { name: 'title' });
    // The 30-day answer lands after the 7-day one: it must neither replace it nor bring the placeholder back.
    await act(async () => resolveSlow(STATS));
    expect(cells(within(table.querySelector('tfoot')!).getByRole('row'))[1]).toBe('99');
    expect(screen.queryByRole('status', { name: 'loading' })).not.toBeInTheDocument();
  });

  it('says it is loading', () => {
    convexQuery.mockReturnValue(new Promise(() => {}));
    render(<CampaignsPanel linkPaths={LINK_PATHS} />);
    expect(screen.getByRole('status', { name: 'loading' })).toBeInTheDocument();
  });

  it('shows the unattributed row and the total when no signup came from a campaign', async () => {
    convexQuery.mockResolvedValue({
      ...STATS,
      totals: { signups: 3, tagged: 0, attributed: 0, onboarded: 1, paid: 0 },
      campaigns: [{ source: '(unattributed)', medium: null, campaign: null, signups: 3, onboarded: 1, paid: 0 }],
    });
    render(<CampaignsPanel linkPaths={LINK_PATHS} />);
    const table = await screen.findByRole('table', { name: 'title' });
    expect(within(table).getAllByRole('row').slice(1).map(cells)).toEqual([
      ['sourceLabel.unattributed', '3', '1 33%', '0 0%'],
      ['total', '3', '1 33%', '0 0%'],
    ]);
  });

  it('shows an empty state without signups', async () => {
    convexQuery.mockResolvedValue({
      ...STATS,
      totals: { signups: 0, tagged: 0, attributed: 0, onboarded: 0, paid: 0 },
      campaigns: [],
    });
    render(<CampaignsPanel linkPaths={LINK_PATHS} />);
    expect(await screen.findByText('empty')).toBeInTheDocument();
    expect(screen.queryByRole('table')).not.toBeInTheDocument();
  });

  it('keeps a failed load inside the card and recovers on retry', async () => {
    const user = userEvent.setup();
    convexQuery.mockRejectedValueOnce(new Error('boom'));
    render(<CampaignsPanel linkPaths={LINK_PATHS} />);

    expect(await screen.findByRole('alert')).toHaveTextContent('error');
    expect(screen.queryByRole('table')).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'retry' }));
    expect(await screen.findByRole('table', { name: 'title' })).toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('keeps the link maker in the same card, under the table', async () => {
    render(<CampaignsPanel linkPaths={LINK_PATHS} />);
    await screen.findByRole('table', { name: 'title' });
    const panel = screen.getByRole('region', { name: 'title' });
    expect(within(panel).getByRole('textbox', { name: 'campaign' })).toBeInTheDocument();
    expect(screen.getAllByRole('region')).toHaveLength(1);
  });
});
