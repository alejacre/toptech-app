import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { mockUseQuery } from '../../../../mocks/convex';
import { render } from '../../../../utils/render';
import { EditionForm } from '@/components/admin/newsletter/edition-form';

const FILLED = {
  title: 'Haz el diagnóstico completo',
  previewText: 'Cuatro minutos',
  tipOfTheWeek: { title: 'Tip', content: 'Contenido' },
  featuredResource: {
    title: 'Diagnóstico',
    description: 'Desc',
    url: 'https://www.toptech.es/diagnostico',
    type: 'tool' as const,
  },
  motivationalQuote: { quote: 'Cita', author: 'Laura' },
};

const BY_SEGMENT = { A: 3, B: 0, C: 5, D: 1, E: 0, M: 0, none: 180 };

beforeEach(() => {
  mockUseQuery.mockImplementation(((_ref: unknown, args?: { segments?: string[] }) => {
    const segments = args?.segments ?? [];
    const recipients = segments.length
      ? segments.reduce((sum, s) => sum + BY_SEGMENT[s as keyof typeof BY_SEGMENT], 0)
      : 189;
    return { recipients, bySegment: BY_SEGMENT };
  }) as never);
});

describe('EditionForm audience', () => {
  it('shows how many consented subscribers each segment has and who the edition reaches', async () => {
    const user = userEvent.setup();
    render(<EditionForm initialData={FILLED} onSave={vi.fn()} onPreview={vi.fn()} isSaving={false} />);

    const audience = screen.getByRole('group', { name: 'audience.title' });
    expect(within(audience).getByText('audience.reach')).toBeInTheDocument();
    await user.click(within(audience).getByRole('button', { name: /segments\.C \(C\)/ }));
    expect(within(audience).getByRole('button', { name: /segments\.C \(C\)/ })).toHaveAttribute('aria-pressed', 'true');
  });

  it('asks to confirm the recipient count before sending, then sends with the chosen segments', async () => {
    const user = userEvent.setup();
    const onSave = vi.fn().mockResolvedValue(undefined);
    render(<EditionForm initialData={FILLED} onSave={onSave} onPreview={vi.fn()} isSaving={false} />);

    await user.click(screen.getByRole('button', { name: /segments\.C \(C\)/ }));
    await user.click(screen.getByRole('button', { name: /audience\.none/ }));
    await user.click(screen.getByRole('button', { name: 'actions.sendNow' }));

    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText('audience.confirmSend.title')).toBeInTheDocument();
    expect(onSave).not.toHaveBeenCalled();
    await user.click(within(dialog).getByRole('button', { name: 'audience.confirmSend.confirm' }));

    await waitFor(() =>
      expect(onSave).toHaveBeenCalledWith(expect.objectContaining({ audience: { segments: ['C', 'none'] } }), 'send'),
    );
  });

  it('saves a draft for everyone when no segment is picked', async () => {
    const user = userEvent.setup();
    const onSave = vi.fn().mockResolvedValue(undefined);
    render(<EditionForm initialData={FILLED} onSave={onSave} onPreview={vi.fn()} isSaving={false} />);

    await user.click(screen.getByRole('button', { name: 'actions.saveDraft' }));
    await waitFor(() => expect(onSave).toHaveBeenCalledWith(expect.objectContaining({ audience: undefined }), 'draft'));
  });
});
