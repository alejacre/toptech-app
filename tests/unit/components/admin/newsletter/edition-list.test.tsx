import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { render } from '../../../../utils/render';
import { EditionList } from '@/components/admin/newsletter/edition-list';
import type { Doc, Id } from '../../../../../convex/_generated/dataModel';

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

type Edition = Doc<'newsletterEditions'>;

function edition(overrides: Partial<Edition> & Pick<Edition, '_id' | 'status'>): Edition {
  return {
    _creationTime: 0,
    editionNumber: 1,
    title: 'Edition title',
    previewText: 'Preview text',
    tipOfTheWeek: { title: 'Tip', content: 'Content' },
    featuredResource: { title: 'Resource', description: 'Desc', url: 'https://example.com', type: 'guide' },
    motivationalQuote: { quote: 'Quote', author: 'Author' },
    ...overrides,
  } as Edition;
}

const draft = edition({
  _id: 'draft_1' as Id<'newsletterEditions'>,
  status: 'draft',
  editionNumber: 1,
  title: 'Draft',
});
const scheduled = edition({
  _id: 'scheduled_1' as Id<'newsletterEditions'>,
  status: 'scheduled',
  editionNumber: 2,
  title: 'Scheduled',
  scheduledFor: Date.UTC(2026, 8, 10, 9, 0),
});
const sent = edition({
  _id: 'sent_1' as Id<'newsletterEditions'>,
  status: 'sent',
  editionNumber: 3,
  title: 'Sent',
  sentAt: Date.UTC(2026, 8, 1),
  recipientCount: 42,
});
const sending = edition({
  _id: 'sending_1' as Id<'newsletterEditions'>,
  status: 'sending',
  editionNumber: 4,
  title: 'Sending',
});

function rowTitles(): string[] {
  return screen.getAllByRole('listitem').map((row) => within(row).getByRole('heading').textContent ?? '');
}

describe('EditionList', () => {
  it('renders every edition status through the shared status namespace', () => {
    render(<EditionList editions={[draft, scheduled, sent]} />);

    for (const row of screen.getAllByRole('listitem')) expect(row).toBeInTheDocument();
    expect(rowTitles()).toEqual(['Draft', 'Scheduled', 'Sent']);
  });

  it('numbers Career Drop issues only, not plain campaign emails', () => {
    const plain = edition({
      _id: 'plain_1' as Id<'newsletterEditions'>,
      status: 'draft',
      editionNumber: 0,
      kind: 'plain',
      title: 'E01 asunto A',
    });
    render(<EditionList editions={[draft, plain]} />);
    expect(screen.getByText('#1')).toBeInTheDocument();
    expect(screen.queryByText('#0')).not.toBeInTheDocument();
    expect(screen.getByText('E01 asunto A')).toBeInTheDocument();
  });

  it('names the status of every edition but the sent ones, which show their recipients', () => {
    render(<EditionList editions={[draft, sent]} />);

    const [draftRow, sentRow] = screen.getAllByRole('listitem');
    expect(within(draftRow).getByText('draft')).toBeInTheDocument();
    expect(within(sentRow).queryByText('sent')).not.toBeInTheDocument();
    expect(within(sentRow).getByText('recipients')).toBeInTheDocument();
  });

  it('filters the list with one-click status chips, sending counting as scheduled', async () => {
    const user = userEvent.setup();
    render(<EditionList editions={[draft, scheduled, sent, sending]} />);

    const wide = screen.getByRole('radiogroup', { name: 'filters.sheetTitle' });
    await user.click(within(wide).getByRole('radio', { name: /^scheduled/ }));
    expect(rowTitles()).toEqual(['Scheduled', 'Sending']);

    await user.click(within(wide).getByRole('radio', { name: /^sent/ }));
    expect(rowTitles()).toEqual(['Sent']);

    await user.click(within(wide).getByRole('radio', { name: /^filters\.all/ }));
    expect(rowTitles()).toHaveLength(4);
  });

  it('only offers the failed chip when an edition failed', () => {
    const failed = edition({ _id: 'failed_1' as Id<'newsletterEditions'>, status: 'failed', title: 'Failed' });
    const { unmount } = render(<EditionList editions={[draft]} />);
    expect(
      within(screen.getByRole('radiogroup', { name: 'filters.sheetTitle' })).queryByRole('radio', { name: /^failed/ }),
    ).toBeNull();
    unmount();

    render(<EditionList editions={[draft, failed]} />);
    expect(
      within(screen.getByRole('radiogroup', { name: 'filters.sheetTitle' })).getByRole('radio', { name: /^failed/ }),
    ).toBeInTheDocument();
  });

  it('opens every edition but a sending one from its row', () => {
    render(<EditionList editions={[draft, scheduled, sent, sending]} />);

    expect(screen.getByRole('link', { name: 'Draft' })).toHaveAttribute('href', '/admin/newsletter/editor/draft_1');
    expect(screen.getByRole('link', { name: 'Sent' })).toHaveAttribute('href', '/admin/newsletter/editor/sent_1');
    expect(screen.queryByRole('link', { name: 'Sending' })).toBeNull();
  });

  it('keeps rare actions in an overflow menu, offering each only for its valid status', async () => {
    const user = userEvent.setup();
    const onDelete = vi.fn();
    const onDuplicate = vi.fn();
    const onSendToAdmins = vi.fn();
    render(
      <EditionList
        editions={[draft, sent]}
        onDelete={onDelete}
        onDuplicate={onDuplicate}
        onSendToAdmins={onSendToAdmins}
      />,
    );

    // No inline action buttons: one "more" trigger per row, named after its edition.
    expect(screen.getByRole('button', { name: 'actions.more:Draft' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'actions.more:Sent' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'actions.delete' })).toBeNull();
    const [draftMenu, sentMenu] = screen.getAllByRole('button', { name: /^actions\.more/ });

    await user.click(draftMenu);
    expect(screen.getByRole('menuitem', { name: 'actions.sendTest' })).toBeInTheDocument();
    expect(screen.queryByRole('menuitem', { name: 'actions.duplicate' })).toBeNull();
    await user.click(screen.getByRole('menuitem', { name: 'actions.delete' }));
    expect(onDelete).toHaveBeenCalledWith(draft._id);

    await user.click(sentMenu);
    // Test sends only make sense before the real send; duplicate is the way forward for a sent edition.
    expect(screen.queryByRole('menuitem', { name: 'actions.sendTest' })).toBeNull();
    await user.click(screen.getByRole('menuitem', { name: 'actions.duplicate' }));
    expect(onDuplicate).toHaveBeenCalledWith(sent._id);
  });

  it('shows the translated empty state with a link to create the first edition', () => {
    render(<EditionList editions={[]} />);

    expect(screen.getByText('empty')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'createFirst' })).toHaveAttribute('href', '/admin/newsletter/editor');
  });
});
