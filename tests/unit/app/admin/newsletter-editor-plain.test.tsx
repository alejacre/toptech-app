import { Suspense } from 'react';
import { act, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { getFunctionName } from 'convex/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { mockUseAction, mockUseMutation, mockUseQuery } from '../../../mocks/convex';
import { render } from '../../../utils/render';

vi.mock('@/i18n/navigation', () => ({ useRouter: () => ({ push: vi.fn() }) }));

import EditNewsletterEditionPage from '@/app/[locale]/admin/(protected)/newsletter/editor/[id]/page';

const sendTestTo = vi.fn();
const previewAudience = vi.fn();

const PLAIN = {
  _id: 'ed_9',
  status: 'scheduled',
  editionNumber: 9,
  kind: 'plain',
  title: 'E01 · asunto A',
  previewText: 'Cuatro minutos',
  plain: { subject: 'Hola, {nombre}: ¿qué te frena?', preheader: 'Cuatro minutos', body: 'Hola' },
  audience: { segments: [], split: { key: 'e01', arm: 'a' }, excludeProBuyers: true },
};

const QUERIES: Record<string, unknown> = {
  'newsletterEditions:getById': PLAIN,
  'newsletterCampaign:previewEdition': { html: '<p>Hola</p>', subject: 'Hola: ¿qué te frena?' },
  'newsletterCampaign:getEditionStats': [
    {
      id: 'ed_9',
      accepted: 47,
      hardBounces: 0,
      delivered: 47,
      uniqueOpens: 20,
      openRate: 42.6,
      uniqueClicks: 5,
      clickRate: 10.6,
      bounces: 0,
      complaints: 0,
    },
  ],
};

beforeEach(() => {
  sendTestTo.mockReset().mockResolvedValue({ success: true, queued: true });
  previewAudience.mockReset().mockResolvedValue({ recipients: 47, active: 190, excludedBy: {} });
  mockUseAction.mockImplementation(((ref: unknown) =>
    getFunctionName(ref as never) === 'newsletterCampaign:previewCampaignAudience'
      ? previewAudience
      : vi.fn()) as never);
  mockUseMutation.mockImplementation(((ref: unknown) =>
    getFunctionName(ref as never) === 'newsletterCampaign:sendTestTo' ? sendTestTo : vi.fn()) as never);
  mockUseQuery.mockImplementation(((ref: unknown) => QUERIES[getFunctionName(ref as never)]) as never);
});

async function renderPlain() {
  const params = Promise.resolve({ id: 'ed_9' });
  await act(async () => {
    render(
      <Suspense>
        <EditNewsletterEditionPage params={params} />
      </Suspense>,
    );
  });
}

describe('EditNewsletterEditionPage with a plain edition', () => {
  it('shows the email as sent, its audience, its engagement and no template form', async () => {
    await renderPlain();
    expect(await screen.findByText('Hola, {nombre}: ¿qué te frena?')).toBeInTheDocument();
    expect(screen.getByText('Laura · TŌPTĒCH <laura@toptech.es>')).toBeInTheDocument();
    expect(screen.getByText('filters.split')).toBeInTheDocument();
    expect(screen.getByText('filters.excludeProBuyers')).toBeInTheDocument();
    // Engagement: one figure per event, not one long line.
    expect(within(screen.getByRole('list', { name: 'title' })).getAllByRole('listitem')).toHaveLength(5);
    const frame = screen.getByTitle('preview');
    expect(frame).toHaveAttribute('srcdoc', '<p>Hola</p>');
    expect(frame).toHaveAttribute('sandbox', '');
    expect(screen.queryByRole('button', { name: 'actions.saveDraft' })).not.toBeInTheDocument();
  });

  it('sends a test to the one address typed', async () => {
    const user = userEvent.setup();
    await renderPlain();
    await user.type(await screen.findByLabelText('testEmail'), 'laura@example.com');
    await user.click(screen.getByRole('button', { name: 'testSend' }));
    await waitFor(() => expect(sendTestTo).toHaveBeenCalledWith({ id: 'ed_9', email: 'laura@example.com' }));
    // The mutation only queues the send: the panel says so, not that it was sent.
    expect(await screen.findByText('testQueued')).toBeInTheDocument();
  });

  it('counts the recipients on demand', async () => {
    const user = userEvent.setup();
    await renderPlain();
    await user.click(await screen.findByRole('button', { name: 'count' }));
    await waitFor(() => expect(previewAudience).toHaveBeenCalledWith({ editionId: 'ed_9' }));
    expect(await screen.findByText('recipients')).toBeInTheDocument();
  });
});

describe('EditNewsletterEditionPage with the extra line and thumbnail', () => {
  const V2 = {
    ...PLAIN,
    plain: {
      ...PLAIN.plain,
      extraLine: { text: 'Este es tu bloqueo.', segments: ['D'], secondBrakes: ['english'] },
      image: { src: 'https://www.toptech.es/email/bf26/v2-d.png', href: 'https://youtu.be/x', alt: 'Vídeo de Laura' },
    },
    audience: { segments: [], excludeCampaignInactive: true },
  };

  it('shows the extra line with its profiles, the thumbnail and the inactive filter', async () => {
    QUERIES['newsletterEditions:getById'] = V2;
    try {
      await renderPlain();
      expect(await screen.findByText('Este es tu bloqueo.')).toBeInTheDocument();
      expect(screen.getByText('extraLineFor')).toBeInTheDocument();
      expect(screen.getByText('Vídeo de Laura')).toBeInTheDocument();
      expect(screen.getByText('filters.excludeCampaignInactive')).toBeInTheDocument();
    } finally {
      QUERIES['newsletterEditions:getById'] = PLAIN;
    }
  });

  it('previews the email as a chosen profile sees it', async () => {
    QUERIES['newsletterEditions:getById'] = V2;
    const user = userEvent.setup();
    try {
      await renderPlain();
      await user.selectOptions(await screen.findByLabelText('previewAs'), 'segment:D');
      const previewedWith = (expected: Record<string, string>) =>
        mockUseQuery.mock.calls.some(
          ([ref, args]) =>
            getFunctionName(ref as never) === 'newsletterCampaign:previewEdition' &&
            JSON.stringify(args) === JSON.stringify({ id: 'ed_9', ...expected }),
        );
      await waitFor(() => expect(previewedWith({ segment: 'D' })).toBe(true));
      await user.selectOptions(screen.getByLabelText('previewAs'), 'brake:english');
      await waitFor(() => expect(previewedWith({ secondBrake: 'english' })).toBe(true));
    } finally {
      QUERIES['newsletterEditions:getById'] = PLAIN;
    }
  });
});
