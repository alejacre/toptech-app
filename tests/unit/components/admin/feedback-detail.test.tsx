import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { getFunctionName } from 'convex/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { mockUseMutation, mockUseQuery } from '../../../mocks/convex';
import { render } from '../../../utils/render';
import { FeedbackDetail } from '@/components/admin/details/feedback-detail';

// Keys stand in for the copy; values are appended so a test can read them.
vi.mock('next-intl', () => ({
  useTranslations: () => (key: string, values?: Record<string, unknown>) =>
    values ? `${key}:${Object.values(values).join(',')}` : key,
  useLocale: () => 'es',
}));

const mutations = {
  'feedback:updateStatus': vi.fn(),
  'feedback:remove': vi.fn(),
};

function feedback(n: number) {
  return {
    _id: `fb_${n}`,
    message: `message ${n}`,
    feature: 'general',
    status: 'new',
    pageUrl: 'https://www.toptech.es/dashboard',
    createdAt: n,
  };
}

const items = (count: number) => Array.from({ length: count }, (_, i) => feedback(i + 1));

beforeEach(() => {
  for (const mutation of Object.values(mutations)) mutation.mockReset().mockResolvedValue(undefined);
  const resolveMutation = (ref: unknown) =>
    mutations[getFunctionName(ref as never) as keyof typeof mutations] ?? vi.fn();
  mockUseMutation.mockImplementation(
    resolveMutation as unknown as Parameters<typeof mockUseMutation.mockImplementation>[0],
  );
  mockUseQuery.mockReturnValue(items(11));
});

describe('FeedbackDetail', () => {
  it('falls back to the last page that still exists when the list shrinks under the open page', async () => {
    const user = userEvent.setup();
    const { rerender } = render(<FeedbackDetail />);

    await user.click(screen.getByRole('button', { name: 'pagination.next' }));
    // Newest first: page 2 holds only the oldest item.
    expect(screen.getByText('message 1')).toBeInTheDocument();

    // That item is deleted (here or by another admin): page 2 no longer exists.
    mockUseQuery.mockReturnValue(items(11).slice(1));
    rerender(<FeedbackDetail />);

    expect(screen.queryByText('noResultsWithFilters')).not.toBeInTheDocument();
    expect(screen.getByText('message 11')).toBeInTheDocument();
    expect(screen.getAllByText(/^message \d+$/)).toHaveLength(10);
  });

  it('reports a failed status change', async () => {
    const user = userEvent.setup();
    mutations['feedback:updateStatus'].mockRejectedValueOnce(new Error('boom'));
    render(<FeedbackDetail />);

    await user.selectOptions(screen.getAllByRole('combobox', { name: /^statusAria/ })[0], 'reviewed');

    expect(mutations['feedback:updateStatus']).toHaveBeenCalledWith({ feedbackId: 'fb_11', status: 'reviewed' });
    expect(await screen.findByRole('alert')).toHaveTextContent('errors.update');
  });

  it('shows the current status as the selected, enabled option of each card', () => {
    render(<FeedbackDetail />);

    const select = screen.getAllByRole('combobox', { name: /^statusAria/ })[0];
    expect(select).toHaveValue('new');
    expect(select).toBeEnabled();
    expect(screen.queryByRole('button', { name: 'statuses.new' })).not.toBeInTheDocument();
  });

  it('names each status select after the sender, or the start of the message without one', () => {
    mockUseQuery.mockReturnValue([
      { ...feedback(1), email: 'ana@example.com' },
      { ...feedback(2), message: 'El botón de descargar el CV no hace nada en el móvil' },
    ]);
    render(<FeedbackDetail />);

    const names = screen
      .getAllByRole('combobox', { name: /^statusAria/ })
      .map((select) => select.getAttribute('aria-label'));
    expect(names).toEqual([
      'statusAria:message,El botón de descargar el CV no hace nada…',
      'statusAria:email,ana@example.com',
    ]);
  });

  it('falls back to the date when a report has neither sender nor message text', () => {
    mockUseQuery.mockReturnValue([{ ...feedback(1), message: '  \n ' }]);
    render(<FeedbackDetail />);

    const date = new Intl.DateTimeFormat('es', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
    expect(screen.getByRole('combobox', { name: /^statusAria/ })).toHaveAttribute(
      'aria-label',
      `statusAria:date,${date.format(new Date(1))}`,
    );
  });

  it('names each row menu after its sender, else the start of its message', () => {
    mockUseQuery.mockReturnValue([{ ...feedback(2), email: 'ana@example.com' }, feedback(1)]);
    render(<FeedbackDetail />);
    expect(screen.getByRole('button', { name: 'moreActions:ana@example.com' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'moreActions:message 1' })).toBeInTheDocument();
  });

  it('clamps a long message to three lines with a toggle to read it all', async () => {
    const user = userEvent.setup();
    const long = 'Una frase larga sobre el informe. '.repeat(12).trim();
    mockUseQuery.mockReturnValue([{ ...feedback(2), message: long }, feedback(1)]);
    render(<FeedbackDetail />);

    // A short message needs no toggle.
    expect(screen.getAllByRole('button', { name: 'showMore' })).toHaveLength(1);
    const toggle = screen.getByRole('button', { name: 'showMore' });
    const message = screen.getByText(long);
    expect(message).toHaveClass('line-clamp-3');
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
    expect(toggle).toHaveAttribute('aria-controls', message.id);

    await user.click(toggle);
    expect(message).not.toHaveClass('line-clamp-3');
    expect(screen.getByRole('button', { name: 'showLess' })).toHaveAttribute('aria-expanded', 'true');

    await user.click(screen.getByRole('button', { name: 'showLess' }));
    expect(message).toHaveClass('line-clamp-3');
  });

  it('filters by tool with the same chips as the status filter', async () => {
    const user = userEvent.setup();
    mockUseQuery.mockReturnValue([{ ...feedback(2), feature: 'cvRoast' }, feedback(1)]);
    render(<FeedbackDetail />);

    const tools = screen.getByRole('radiogroup', { name: 'featureFilter' });
    expect(screen.queryByRole('tablist')).not.toBeInTheDocument();

    await user.click(within(tools).getByRole('radio', { name: /features\.cvRoast/ }));
    expect(screen.queryByText('message 1')).not.toBeInTheDocument();
    expect(screen.getByText('message 2')).toBeInTheDocument();
  });

  it('keeps the delete dialog open with an error when the delete fails', async () => {
    const user = userEvent.setup();
    mutations['feedback:remove'].mockRejectedValueOnce(new Error('boom'));
    render(<FeedbackDetail />);

    await user.click(screen.getAllByRole('button', { name: /^moreActions/ })[0]);
    await user.click(await screen.findByRole('menuitem', { name: 'delete' }));
    const dialog = await screen.findByRole('dialog');
    await user.click(within(dialog).getByRole('button', { name: 'confirm' }));

    expect(await within(dialog).findByRole('alert')).toHaveTextContent('errors.delete');
  });

  it('opens on new reports and offers read, archived and every report as chips', async () => {
    const user = userEvent.setup();
    mockUseQuery.mockReturnValue([
      feedback(1),
      { ...feedback(2), status: 'reviewed' },
      { ...feedback(3), status: 'archived' },
      { ...feedback(4), status: 'archived' },
    ]);
    render(<FeedbackDetail />);

    expect(screen.getAllByText(/^message \d+$/).map((el) => el.textContent)).toEqual(['message 1']);
    const archived = screen.getByRole('radio', { name: /statuses\.archived/ });

    await user.click(screen.getByRole('radio', { name: /statuses\.reviewed/ }));
    expect(screen.getAllByText(/^message \d+$/).map((el) => el.textContent)).toEqual(['message 2']);

    await user.click(archived);
    expect(screen.getAllByText(/^message \d+$/).map((el) => el.textContent)).toEqual(['message 4', 'message 3']);

    await user.click(screen.getByRole('radio', { name: /^all/ }));
    expect(screen.getAllByText(/^message \d+$/)).toHaveLength(4);
  });

  it('sorts newest first by default and oldest first on request', async () => {
    const user = userEvent.setup();
    mockUseQuery.mockReturnValue([feedback(1), feedback(3), feedback(2)]);
    render(<FeedbackDetail />);

    const sort = screen.getByRole('combobox', { name: 'sort.label' });
    expect(sort).toHaveValue('newest');
    expect(screen.getAllByText(/^message \d+$/).map((el) => el.textContent)).toEqual([
      'message 3',
      'message 2',
      'message 1',
    ]);

    await user.selectOptions(sort, 'oldest');
    expect(screen.getAllByText(/^message \d+$/).map((el) => el.textContent)).toEqual([
      'message 1',
      'message 2',
      'message 3',
    ]);
  });

  it('finds reports by sender or page from one search box', async () => {
    const user = userEvent.setup();
    mockUseQuery.mockReturnValue([
      { ...feedback(1), email: 'ana@example.com' },
      { ...feedback(2), pageUrl: 'https://www.toptech.es/salary' },
    ]);
    render(<FeedbackDetail />);

    const search = screen.getByRole('searchbox', { name: 'search' });
    await user.type(search, '/salary');
    expect(screen.getAllByText(/^message \d+$/).map((el) => el.textContent)).toEqual(['message 2']);
    await user.clear(search);
    await user.type(search, 'ana@');
    expect(screen.getAllByText(/^message \d+$/).map((el) => el.textContent)).toEqual(['message 1']);
  });
});
