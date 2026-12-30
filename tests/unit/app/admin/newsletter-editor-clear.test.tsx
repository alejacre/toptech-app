import { Suspense } from 'react';
import { act, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { getFunctionName } from 'convex/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { mockUseMutation, mockUseQuery } from '../../../mocks/convex';
import { render } from '../../../utils/render';

vi.mock('@/i18n/navigation', () => ({ useRouter: () => ({ push: vi.fn() }) }));

import EditNewsletterEditionPage from '@/app/[locale]/admin/(protected)/newsletter/editor/[id]/page';

const updateEdition = vi.fn();

const DRAFT = {
  _id: 'ed_1',
  status: 'draft',
  editionNumber: 4,
  title: 'Edición',
  previewText: 'Preview',
  tipOfTheWeek: { title: 'Tip', content: 'Contenido' },
  featuredResource: { title: 'Recurso', description: 'Desc', url: 'https://www.toptech.es/r', type: 'tool' },
  motivationalQuote: { quote: 'Cita', author: 'Laura' },
  communityHighlight: { content: 'Logro' },
  ctaSection: { title: 'Reserva', buttonText: 'Ir', url: 'https://www.toptech.es/oferta' },
};

beforeEach(() => {
  updateEdition.mockReset().mockResolvedValue({ success: true });
  mockUseMutation.mockImplementation(((ref: unknown) =>
    getFunctionName(ref as never) === 'newsletterEditions:update' ? updateEdition : vi.fn()) as never);
  mockUseQuery.mockImplementation(((ref: unknown) =>
    getFunctionName(ref as never) === 'newsletterEditions:getById'
      ? DRAFT
      : { recipients: 10, bySegment: {} }) as never);
});

async function renderDraft() {
  const params = Promise.resolve({ id: 'ed_1' });
  await act(async () => {
    render(
      <Suspense>
        <EditNewsletterEditionPage params={params} />
      </Suspense>,
    );
  });
  return screen.findByRole('button', { name: 'actions.saveDraft' });
}

describe('EditNewsletterEditionPage optional sections', () => {
  it('asks the server to remove a section the admin closed', async () => {
    const user = userEvent.setup();
    const save = await renderDraft();

    const cta = screen.getByRole('group', { name: 'sections.cta' });
    await user.click(within(cta).getByRole('button', { name: 'removeSection' }));
    await user.click(save);

    await waitFor(() =>
      expect(updateEdition).toHaveBeenCalledWith(
        expect.objectContaining({ ctaSection: null, communityHighlight: { content: 'Logro' } }),
      ),
    );
  });
});
