import { Suspense } from 'react';
import { act, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { getFunctionName } from 'convex/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { mockUseMutation, mockUseQuery } from '../../../mocks/convex';
import { render } from '../../../utils/render';

// The locale-aware router keeps /en, /fr… in the URL; next/navigation's would drop it.
const push = vi.hoisted(() => vi.fn());
vi.mock('@/i18n/navigation', () => ({ useRouter: () => ({ push }) }));
vi.mock('next/navigation', () => ({
  useRouter: () => {
    throw new Error('use the locale-aware router from @/i18n/navigation');
  },
}));

import EditNewsletterEditionPage from '@/app/[locale]/admin/(protected)/newsletter/editor/[id]/page';

const duplicateAsDraft = vi.fn();

const SENT_EDITION = {
  _id: 'ed_1',
  status: 'sent',
  editionNumber: 4,
  title: 'Edición',
  previewText: 'Preview',
  tipOfTheWeek: { title: 'Tip', content: 'Contenido' },
  featuredResource: { title: 'Recurso', description: 'Desc', url: 'https://www.toptech.es/r', type: 'tool' },
  motivationalQuote: { quote: 'Cita', author: 'Laura' },
};

async function renderSentEdition() {
  const params = Promise.resolve({ id: 'ed_1' });
  await act(async () => {
    render(
      <Suspense>
        <EditNewsletterEditionPage params={params} />
      </Suspense>,
    );
  });
  return screen.findByRole('button', { name: 'duplicateAsDraft' });
}

beforeEach(() => {
  push.mockReset();
  duplicateAsDraft.mockReset();
  mockUseMutation.mockImplementation(((ref: unknown) =>
    getFunctionName(ref as never) === 'newsletterEditions:duplicateAsDraft' ? duplicateAsDraft : vi.fn()) as never);
  mockUseQuery.mockImplementation(((ref: unknown) =>
    getFunctionName(ref as never) === 'newsletterEditions:getById' ? SENT_EDITION : undefined) as never);
});

describe('EditNewsletterEditionPage duplicate', () => {
  it('says the edition was already sent and how to make a new version', async () => {
    await renderSentEdition();
    expect(screen.getByText('alreadySent')).toBeInTheDocument();
  });

  it('creates one draft per click while the first duplicate is running', async () => {
    const user = userEvent.setup();
    let finish: (value: { id: string }) => void = () => {};
    duplicateAsDraft.mockReturnValue(new Promise((resolve) => (finish = resolve)));
    const button = await renderSentEdition();

    await user.click(button);
    await user.click(button);
    expect(duplicateAsDraft).toHaveBeenCalledTimes(1);
    expect(button).toBeDisabled();

    await act(async () => finish({ id: 'ed_2' }));
    expect(push).toHaveBeenCalledWith('/admin/newsletter/editor/ed_2');
  });

  it('shows an error and lets the admin retry when duplicating fails', async () => {
    const user = userEvent.setup();
    duplicateAsDraft.mockRejectedValueOnce(new Error('boom'));
    const button = await renderSentEdition();

    await user.click(button);

    expect(await screen.findByRole('alert')).toHaveTextContent('duplicateError');
    await waitFor(() => expect(button).toBeEnabled());
    expect(push).not.toHaveBeenCalled();
  });
});
