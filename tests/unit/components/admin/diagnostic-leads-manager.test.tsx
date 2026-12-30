import { act, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { getFunctionName } from 'convex/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { mockUseMutation, mockUseQuery } from '../../../mocks/convex';
import { render } from '../../../utils/render';
import { AdminDiagnosticLeadsManager } from '@/components/admin/diagnostic-leads-manager';

// The funnel panel loads its own data; it has its own tests.
vi.mock('@/components/admin/diagnostic-funnel-panel', () => ({ DiagnosticFunnelPanel: () => null }));

// Keys stand in for the copy, with the count or the host they carry.
vi.mock('next-intl', () => ({
  useTranslations: () => (key: string, values?: Record<string, unknown>) =>
    key === 'showResults' ? `${key}:${values?.count}` : key === 'funnel.referral' ? `${key}:${values?.host}` : key,
  useLocale: () => 'es',
}));

/** A promise the test settles by hand, to order concurrent saves. */
function deferred() {
  let resolve: (value?: unknown) => void = () => {};
  let reject: (reason?: unknown) => void = () => {};
  const promise = new Promise((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

const mutations = {
  'careerDiagnosticLeads:update': vi.fn(),
  'careerDiagnosticLeads:deleteByEmail': vi.fn(),
};

const LEADS = [
  {
    _id: 'lead_1',
    name: 'Ana',
    email: 'ana@example.com',
    formVersion: 'short-v1',
    segment: 'C',
    score: 9,
    maxScore: 9,
    classification: 'hot',
    origin: { utm_source: 'linkedin' },
    status: 'new',
    createdAt: Date.UTC(2026, 7, 23, 12),
    submissions: 2,
    paid: false,
    marketingOptIn: true,
  },
  {
    _id: 'lead_2',
    name: 'Luis',
    email: 'luis@example.com',
    formVersion: 'short-v1',
    segment: 'A',
    score: 3,
    maxScore: 9,
    classification: 'cold',
    origin: { referrer: 'www.instagram.com', landingPath: '/diagnostico' },
    status: 'new',
    createdAt: Date.UTC(2026, 7, 22, 12),
    submissions: 1,
    paid: false,
  },
];

const EMPTY_LIST = { leads: [], counts: { all: 0, hot: 0, warm: 0, cold: 0 }, total: 0 };

type ListArgs =
  { classification?: string; search?: string; segment?: string; form?: string; source?: string } | undefined;

const listResults = new Map<string, unknown>();
/**
 * Stands in for the server: it filters by temperature and counts over the whole
 * window. Like Convex, the same arguments give the same object on every render.
 */
function listResult(args: ListArgs) {
  const key = JSON.stringify(args ?? {});
  if (!listResults.has(key)) {
    const leads = LEADS.filter((lead) => !args?.classification || lead.classification === args.classification);
    listResults.set(key, { leads, counts: { all: 40, hot: 12, warm: 20, cold: 8 }, total: 40 });
  }
  return listResults.get(key);
}

const listCalls = () =>
  mockUseQuery.mock.calls
    .filter(([ref]) => getFunctionName(ref as never) === 'careerDiagnosticLeads:list')
    .map(([, args]) => args as ListArgs);

beforeEach(() => {
  for (const mutation of Object.values(mutations)) mutation.mockReset().mockResolvedValue(undefined);
  const resolveMutation = (ref: unknown) =>
    mutations[getFunctionName(ref as never) as keyof typeof mutations] ?? vi.fn();
  mockUseMutation.mockImplementation(
    resolveMutation as unknown as Parameters<typeof mockUseMutation.mockImplementation>[0],
  );
  listResults.clear();
  mockUseQuery.mockImplementation(((ref: unknown, args: unknown) =>
    getFunctionName(ref as never) === 'diagnosticFunnel:get'
      ? { days: 30, totals: { started: 0, completed: 0, leads: 0, paid: 0 }, sources: [] }
      : listResult(args as ListArgs)) as never);
});

/** The leads table (the funnel panel above it is a table too). */
const leadsTable = () =>
  screen.getAllByRole('table').find((table) => within(table).queryByRole('columnheader', { name: 'columns.status' }))!;

async function openDetails(user: ReturnType<typeof userEvent.setup>, index: number): Promise<HTMLElement> {
  await user.click(screen.getAllByRole('button', { name: 'actions.details' })[index]);
  return screen.findByRole('dialog', { name: LEADS[index].name });
}

const confirmDialog = () => screen.findByRole('dialog', { name: 'confirmDelete.title' });

describe('AdminDiagnosticLeadsManager', () => {
  it('keeps only the summary columns in the row', () => {
    render(<AdminDiagnosticLeadsManager />);

    const headers = within(leadsTable())
      .getAllByRole('columnheader')
      .map((header) => header.textContent);
    expect(headers).toEqual(['columns.name', 'columns.segment', 'columns.status', '']);
    for (const moved of ['columns.date', 'columns.email', 'columns.paid', 'columns.marketing', 'columns.notes']) {
      expect(screen.queryByRole('columnheader', { name: moved })).not.toBeInTheDocument();
    }
  });

  it('says when the server returned only the latest matches', () => {
    render(<AdminDiagnosticLeadsManager />);
    expect(screen.getByText(/^truncated/)).toBeInTheDocument();
  });

  it('asks the server for the selected temperature', async () => {
    const user = userEvent.setup();
    render(<AdminDiagnosticLeadsManager />);
    expect(listCalls().at(-1)).toEqual({ search: undefined, classification: undefined });

    const wide = screen.getByRole('radiogroup', { name: 'filters.sheetTitle' });
    await user.click(within(wide).getByRole('radio', { name: /classification\.cold/ }));
    expect(listCalls().at(-1)).toEqual({ search: undefined, classification: 'cold' });
    expect(within(leadsTable()).queryByText('Ana')).not.toBeInTheDocument();
    expect(within(leadsTable()).getByText('Luis')).toBeInTheDocument();

    await user.click(within(wide).getByRole('radio', { name: /filters\.all/ }));
    expect(listCalls().at(-1)).toEqual({ search: undefined, classification: undefined });
  });

  it('sends the search to the server once typing pauses', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
      render(<AdminDiagnosticLeadsManager />);

      await user.type(screen.getByRole('searchbox', { name: 'filters.search' }), 'luis');
      expect(listCalls().some((args) => args?.search === 'l' || args?.search === 'lu')).toBe(false);

      await act(async () => {
        vi.advanceTimersByTime(400);
      });
      expect(listCalls().at(-1)).toEqual({ search: 'luis', classification: undefined });
    } finally {
      vi.useRealTimers();
    }
  });

  it('combines segment, form and source with the temperature on the server', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
      render(<AdminDiagnosticLeadsManager />);

      await user.selectOptions(screen.getByRole('combobox', { name: 'filters.segment' }), 'C');
      await user.selectOptions(screen.getByRole('combobox', { name: 'filters.form' }), 'long');
      await user.click(screen.getByRole('radio', { name: /classification\.hot/ }));
      await user.type(screen.getByRole('textbox', { name: 'filters.source' }), 'linkedin');
      await act(async () => {
        vi.advanceTimersByTime(400);
      });

      expect(listCalls().at(-1)).toEqual({
        search: undefined,
        classification: 'hot',
        segment: 'C',
        form: 'long',
        source: 'linkedin',
      });
    } finally {
      vi.useRealTimers();
    }
  });

  it('shows how many of those filters are active and clears them in one action', async () => {
    const user = userEvent.setup();
    render(<AdminDiagnosticLeadsManager />);
    expect(screen.queryByRole('button', { name: /filters\.clear/ })).not.toBeInTheDocument();

    await user.selectOptions(screen.getByRole('combobox', { name: 'filters.segment' }), 'A');
    await user.selectOptions(screen.getByRole('combobox', { name: 'filters.form' }), 'short');
    const clear = screen.getByRole('button', { name: /filters\.clear/ });
    expect(clear).toHaveTextContent('2');

    await user.click(clear);
    expect(screen.getByRole('combobox', { name: 'filters.segment' })).toHaveValue('');
    expect(screen.getByRole('combobox', { name: 'filters.form' })).toHaveValue('');
    expect(listCalls().at(-1)).toEqual({ search: undefined, classification: undefined });
  });

  it('keeps the last list on screen while a new filter loads', async () => {
    const user = userEvent.setup();
    render(<AdminDiagnosticLeadsManager />);
    mockUseQuery.mockImplementation(((ref: unknown) =>
      getFunctionName(ref as never) === 'diagnosticFunnel:get'
        ? { days: 30, totals: { started: 0, completed: 0, leads: 0, paid: 0 }, sources: [] }
        : undefined) as never);

    await user.click(screen.getByRole('radio', { name: /classification\.cold/ }));
    expect(screen.queryByRole('status', { name: 'loading' })).not.toBeInTheDocument();
    expect(within(leadsTable()).getByText('Ana')).toBeInTheDocument();
  });

  it('keeps name, status and the details button in columns that stay visible on a phone', () => {
    render(<AdminDiagnosticLeadsManager />);

    const [, ana] = within(leadsTable()).getAllByRole('row');
    const phoneCells = within(ana)
      .getAllByRole('cell')
      .filter((cell) => !cell.className.includes('hidden'));
    expect(phoneCells).toHaveLength(3);
    expect(phoneCells[0]).toHaveTextContent('Ana');
    expect(phoneCells[0]).toHaveTextContent('ana@example.com');
    expect(within(phoneCells[1]).getByRole('combobox', { name: 'aria.status' })).toBeInTheDocument();
    expect(within(phoneCells[2]).getByRole('button', { name: 'actions.details' })).toBeInTheDocument();
  });

  it('keeps the open details when the list stops including that lead, and refreshes them while it does', async () => {
    const user = userEvent.setup();
    const { rerender } = render(<AdminDiagnosticLeadsManager />);
    const ana = await openDetails(user, 0);

    const withAna = { ...EMPTY_LIST, leads: [{ ...LEADS[0], status: 'won', paid: true }] };
    mockUseQuery.mockImplementation(((ref: unknown) =>
      getFunctionName(ref as never) === 'diagnosticFunnel:get'
        ? { days: 30, totals: { started: 0, completed: 0, leads: 0, paid: 0 }, sources: [] }
        : withAna) as never);
    rerender(<AdminDiagnosticLeadsManager />);
    expect(within(ana).getByText('paid.yes')).toBeInTheDocument();

    const withoutAna = { ...EMPTY_LIST, leads: [LEADS[1]] };
    mockUseQuery.mockImplementation(((ref: unknown) =>
      getFunctionName(ref as never) === 'diagnosticFunnel:get'
        ? { days: 30, totals: { started: 0, completed: 0, leads: 0, paid: 0 }, sources: [] }
        : withoutAna) as never);
    rerender(<AdminDiagnosticLeadsManager />);
    const sheet = screen.getByRole('dialog', { name: 'Ana' });
    expect(within(sheet).getByText('ana@example.com')).toBeInTheDocument();
    expect(within(sheet).getByText('paid.yes')).toBeInTheDocument();
  });

  it('shows whether each lead pays and opted in to marketing emails in its details', async () => {
    const user = userEvent.setup();
    render(<AdminDiagnosticLeadsManager />);

    const ana = await openDetails(user, 0);
    expect(within(ana).getByText('marketing.yes')).toBeInTheDocument();
    expect(within(ana).getByText('paid.no')).toBeInTheDocument();
    expect(within(ana).getByText('linkedin')).toBeInTheDocument();
    await user.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());

    const luis = await openDetails(user, 1);
    expect(within(luis).getByText('marketing.no')).toBeInTheDocument();
  });

  it('shows where a lead came from as the funnel names it: a referring site is not a direct visit', async () => {
    const user = userEvent.setup();
    render(<AdminDiagnosticLeadsManager />);

    const luis = await openDetails(user, 1);
    expect(within(luis).getByText('funnel.referral:instagram.com')).toBeInTheDocument();
    expect(within(luis).queryByText('funnel.direct')).not.toBeInTheDocument();
    expect(within(luis).queryByText('direct')).not.toBeInTheDocument();
  });

  it('shows the empty state with one action that clears active filters', async () => {
    const user = userEvent.setup();
    mockUseQuery.mockImplementation(((ref: unknown) =>
      getFunctionName(ref as never) === 'diagnosticFunnel:get'
        ? { days: 30, totals: { started: 0, completed: 0, leads: 0, paid: 0 }, sources: [] }
        : EMPTY_LIST) as never);
    render(<AdminDiagnosticLeadsManager />);

    expect(screen.getByText('emptyAll')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'openDiagnostic' })).toHaveAttribute('href', '/diagnostico');

    await user.type(screen.getByRole('searchbox', { name: 'filters.search' }), 'x');
    expect(screen.getByText('empty')).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'openDiagnostic' })).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'clearFilters' }));
    expect(screen.getByRole('searchbox', { name: 'filters.search' })).toHaveValue('');
    expect(screen.getByText('emptyAll')).toBeInTheDocument();
  });

  it('requires confirmation before erasing every submission for the lead email, then closes the details', async () => {
    const user = userEvent.setup();
    render(<AdminDiagnosticLeadsManager />);

    const details = await openDetails(user, 0);
    await user.click(within(details).getByRole('button', { name: 'actions.delete' }));
    const dialog = await confirmDialog();
    expect(within(dialog).getByText('confirmDelete.description')).toBeInTheDocument();
    expect(mutations['careerDiagnosticLeads:deleteByEmail']).not.toHaveBeenCalled();

    await user.click(within(dialog).getByRole('button', { name: 'confirm' }));

    await waitFor(() =>
      expect(mutations['careerDiagnosticLeads:deleteByEmail']).toHaveBeenCalledWith({ email: 'ana@example.com' }),
    );
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
  });

  it('does not erase anything when the confirmation is cancelled', async () => {
    const user = userEvent.setup();
    render(<AdminDiagnosticLeadsManager />);

    const details = await openDetails(user, 0);
    await user.click(within(details).getByRole('button', { name: 'actions.delete' }));
    await confirmDialog();
    await user.keyboard('{Escape}');

    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'confirmDelete.title' })).not.toBeInTheDocument());
    expect(mutations['careerDiagnosticLeads:deleteByEmail']).not.toHaveBeenCalled();
  });

  it('keeps the dialog open with an error when the erasure fails, and closes it once it works', async () => {
    const user = userEvent.setup();
    mutations['careerDiagnosticLeads:deleteByEmail'].mockRejectedValueOnce(new Error('boom'));
    render(<AdminDiagnosticLeadsManager />);

    const details = await openDetails(user, 0);
    await user.click(within(details).getByRole('button', { name: 'actions.delete' }));
    const dialog = await confirmDialog();
    await user.click(within(dialog).getByRole('button', { name: 'confirm' }));

    expect(await within(dialog).findByRole('alert')).toHaveTextContent('errors.delete');
    expect(screen.getByRole('dialog', { name: 'confirmDelete.title' })).toBeInTheDocument();

    await user.click(within(dialog).getByRole('button', { name: 'confirm' }));
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'confirmDelete.title' })).not.toBeInTheDocument());
    expect(mutations['careerDiagnosticLeads:deleteByEmail']).toHaveBeenCalledTimes(2);
  });

  it('saves a note from the details', async () => {
    const user = userEvent.setup();
    render(<AdminDiagnosticLeadsManager />);

    const details = await openDetails(user, 0);
    await user.type(within(details).getByRole('textbox', { name: 'aria.notes' }), 'call back');
    await user.tab();

    await waitFor(() =>
      expect(mutations['careerDiagnosticLeads:update']).toHaveBeenCalledWith({ id: 'lead_1', adminNotes: 'call back' }),
    );
  });

  it('keeps a note typed just before the details close with Escape', async () => {
    const user = userEvent.setup();
    render(<AdminDiagnosticLeadsManager />);

    const details = await openDetails(user, 0);
    await user.type(within(details).getByRole('textbox', { name: 'aria.notes' }), 'call back');
    await user.keyboard('{Escape}');

    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(mutations['careerDiagnosticLeads:update']).toHaveBeenCalledTimes(1);
    expect(mutations['careerDiagnosticLeads:update']).toHaveBeenCalledWith({ id: 'lead_1', adminNotes: 'call back' });
  });

  it('restores the saved note and reports the failure when saving a note fails', async () => {
    const user = userEvent.setup();
    mutations['careerDiagnosticLeads:update'].mockRejectedValueOnce(new Error('boom'));
    render(<AdminDiagnosticLeadsManager />);

    const details = await openDetails(user, 0);
    const notes = within(details).getByRole('textbox', { name: 'aria.notes' });
    await user.type(notes, 'call back');
    await user.tab();

    expect(await screen.findByRole('alert')).toHaveTextContent('errors.notes');
    expect(notes).toHaveValue('');
  });

  it('keeps a newer saved note when an older save fails after it', async () => {
    const user = userEvent.setup();
    const first = deferred();
    mutations['careerDiagnosticLeads:update'].mockReturnValueOnce(first.promise).mockResolvedValueOnce(undefined);
    render(<AdminDiagnosticLeadsManager />);

    const details = await openDetails(user, 0);
    const notes = within(details).getByRole('textbox', { name: 'aria.notes' });
    await user.type(notes, 'call');
    await user.tab();
    await user.type(notes, ' back');
    await user.tab();
    expect(mutations['careerDiagnosticLeads:update']).toHaveBeenLastCalledWith({
      id: 'lead_1',
      adminNotes: 'call back',
    });

    await act(async () => first.reject(new Error('boom')));

    expect(notes).toHaveValue('call back');
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('rolls a failed note back to the last note that was saved', async () => {
    const user = userEvent.setup();
    mutations['careerDiagnosticLeads:update'].mockResolvedValueOnce(undefined).mockRejectedValueOnce(new Error('boom'));
    render(<AdminDiagnosticLeadsManager />);

    const details = await openDetails(user, 0);
    const notes = within(details).getByRole('textbox', { name: 'aria.notes' });
    await user.type(notes, 'call');
    await user.tab();
    await user.type(notes, ' back');
    await user.tab();

    expect(await screen.findByRole('alert')).toHaveTextContent('errors.notes');
    expect(notes).toHaveValue('call');
  });

  it('keeps text typed while the newest save was failing, reports it and retries on the next blur', async () => {
    const user = userEvent.setup();
    const first = deferred();
    mutations['careerDiagnosticLeads:update'].mockReturnValueOnce(first.promise).mockResolvedValueOnce(undefined);
    render(<AdminDiagnosticLeadsManager />);

    const details = await openDetails(user, 0);
    const notes = within(details).getByRole('textbox', { name: 'aria.notes' });
    await user.type(notes, 'call');
    await user.tab();
    await user.type(notes, ' back');

    await act(async () => first.reject(new Error('boom')));

    expect(notes).toHaveValue('call back');
    expect(await screen.findByRole('alert')).toHaveTextContent('errors.notes');

    await user.tab();
    expect(mutations['careerDiagnosticLeads:update']).toHaveBeenCalledTimes(2);
    expect(mutations['careerDiagnosticLeads:update']).toHaveBeenLastCalledWith({
      id: 'lead_1',
      adminNotes: 'call back',
    });
  });

  it('shows the note an older save stored when it lands after the newest save failed', async () => {
    const user = userEvent.setup();
    const first = deferred();
    mutations['careerDiagnosticLeads:update']
      .mockReturnValueOnce(first.promise)
      .mockRejectedValueOnce(new Error('boom'))
      .mockResolvedValue(undefined);
    render(<AdminDiagnosticLeadsManager />);

    const details = await openDetails(user, 0);
    const notes = within(details).getByRole('textbox', { name: 'aria.notes' });
    await user.type(notes, 'call');
    await user.tab();
    await user.type(notes, ' back');
    await user.tab();
    expect(await screen.findByRole('alert')).toHaveTextContent('errors.notes');
    expect(notes).toHaveValue('');

    await act(async () => first.resolve());

    // The server now holds "call": the field shows it and a blur does not resend it.
    expect(notes).toHaveValue('call');
    await user.click(notes);
    await user.tab();
    expect(mutations['careerDiagnosticLeads:update']).toHaveBeenCalledTimes(2);
    await user.type(notes, '!');
    await user.tab();
    expect(mutations['careerDiagnosticLeads:update']).toHaveBeenLastCalledWith({ id: 'lead_1', adminNotes: 'call!' });
  });

  it('reports a failed status change', async () => {
    const user = userEvent.setup();
    mutations['careerDiagnosticLeads:update'].mockRejectedValueOnce(new Error('boom'));
    render(<AdminDiagnosticLeadsManager />);

    await user.selectOptions(screen.getAllByRole('combobox', { name: 'aria.status' })[0], 'won');

    expect(await screen.findByRole('alert')).toHaveTextContent('errors.update');
  });
});
