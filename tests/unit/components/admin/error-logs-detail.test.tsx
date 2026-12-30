import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { getFunctionName } from 'convex/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { mockUseMutation, mockUseQuery } from '../../../mocks/convex';
import { render } from '../../../utils/render';
import { ErrorLogsDetail } from '@/components/admin/details/error-logs-detail';

// Keys stand in for the copy; a `name` value is appended so row labels can be told apart.
vi.mock('next-intl', () => ({
  useTranslations: () => (key: string, values?: Record<string, unknown>) =>
    values?.name === undefined ? key : `${key}:${String(values.name)}`,
  useLocale: () => 'es',
  useFormatter: () => ({
    dateTime: (value: Date | number, options?: Intl.DateTimeFormatOptions) =>
      new Intl.DateTimeFormat('es', options).format(value),
  }),
}));

const mutations = {
  'errorLogs:updateStatus': vi.fn(),
  'errorLogs:remove': vi.fn(),
};

const LOGS = [
  {
    _id: 'err_1',
    feature: 'cvRoast',
    phase: 'pdf_parse',
    status: 'new',
    errorMessage: 'PDF has no text layer',
    errorStack: 'at parsePdf (pdf.ts:12)',
    pageUrl: 'https://www.toptech.es/cv-roast',
    timestamp: Date.UTC(2026, 9, 1, 10),
    browserInfo: {
      userAgent: 'Mozilla/5.0',
      platform: 'MacIntel',
      language: 'es',
      viewportWidth: 390,
      viewportHeight: 844,
    },
  },
  {
    _id: 'err_2',
    feature: 'salary',
    phase: 'api_call',
    status: 'new',
    errorMessage: 'Timeout calling model',
    pageUrl: 'https://www.toptech.es/salary',
    timestamp: Date.UTC(2026, 9, 2, 10),
    browserInfo: {
      userAgent: 'Mozilla/5.0',
      platform: 'iPhone',
      language: 'es',
      viewportWidth: 1440,
      viewportHeight: 900,
    },
  },
];

const listArgs = () =>
  mockUseQuery.mock.calls.filter(([ref]) => getFunctionName(ref as never) === 'errorLogs:list').map(([, args]) => args);

beforeEach(() => {
  for (const mutation of Object.values(mutations)) mutation.mockReset().mockResolvedValue(undefined);
  mockUseMutation.mockImplementation(
    ((ref: unknown) => mutations[getFunctionName(ref as never) as keyof typeof mutations] ?? vi.fn()) as never,
  );
  mockUseQuery.mockReset();
  mockUseQuery.mockReturnValue(LOGS);
});

describe('ErrorLogsDetail', () => {
  it('opens on new errors and filters by status and tool with one click', async () => {
    const user = userEvent.setup();
    render(<ErrorLogsDetail />);

    expect(listArgs().at(-1)).toEqual({ feature: undefined, status: 'new' });
    expect(screen.queryByRole('combobox', { name: /filters/ })).not.toBeInTheDocument();

    await user.click(screen.getByRole('radio', { name: 'statuses.resolved' }));
    expect(listArgs().at(-1)).toEqual({ feature: undefined, status: 'resolved' });

    await user.click(screen.getByRole('radio', { name: 'features.salary' }));
    expect(listArgs().at(-1)).toEqual({ feature: 'salary', status: 'resolved' });

    await user.click(screen.getByRole('radio', { name: 'all' }));
    expect(listArgs().at(-1)).toEqual({ feature: 'salary', status: undefined });
  });

  it('finds errors by message or page from the search box', async () => {
    const user = userEvent.setup();
    render(<ErrorLogsDetail />);

    await user.type(screen.getByRole('searchbox', { name: 'search' }), '/salary');

    expect(screen.queryByText('PDF has no text layer')).not.toBeInTheDocument();
    expect(screen.getByText('Timeout calling model')).toBeInTheDocument();
  });

  it('shows the screen size on each row meta line', () => {
    render(<ErrorLogsDetail />);
    const [phone, desktop] = screen.getAllByRole('listitem');
    expect(phone).toHaveTextContent('390×844');
    expect(desktop).toHaveTextContent('1440×900');
  });

  it('names each row menu after its error message', () => {
    render(<ErrorLogsDetail />);
    expect(screen.getByRole('button', { name: 'moreActions:PDF has no text layer' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'moreActions:Timeout calling model' })).toBeInTheDocument();
  });

  it('changes the status from the row select', async () => {
    const user = userEvent.setup();
    render(<ErrorLogsDetail />);

    await user.selectOptions(screen.getAllByRole('combobox', { name: 'statusAria' })[0], 'resolved');

    expect(mutations['errorLogs:updateStatus']).toHaveBeenCalledWith({ errorId: 'err_1', status: 'resolved' });
  });

  it('keeps the browser, the screen and the stack in the details sheet', async () => {
    const user = userEvent.setup();
    render(<ErrorLogsDetail />);

    expect(screen.queryByText('at parsePdf (pdf.ts:12)')).not.toBeInTheDocument();
    // The row itself opens them: its message is the button.
    await user.click(screen.getByRole('button', { name: 'PDF has no text layer' }));

    const sheet = await screen.findByRole('dialog', { name: 'details' });
    expect(within(sheet).getByText('at parsePdf (pdf.ts:12)')).toBeInTheDocument();
    expect(within(sheet).getByText('390×844')).toBeInTheDocument();
    expect(within(sheet).getByText('Mozilla/5.0')).toBeInTheDocument();
  });

  it('deletes an error from the row menu after confirmation', async () => {
    const user = userEvent.setup();
    render(<ErrorLogsDetail />);

    await user.click(screen.getAllByRole('button', { name: /^moreActions/ })[1]);
    await user.click(await screen.findByRole('menuitem', { name: 'delete' }));
    const dialog = await screen.findByRole('dialog', { name: 'deleteTitle' });
    await user.click(within(dialog).getByRole('button', { name: 'confirm' }));

    await waitFor(() => expect(mutations['errorLogs:remove']).toHaveBeenCalledWith({ errorId: 'err_2' }));
  });
});
