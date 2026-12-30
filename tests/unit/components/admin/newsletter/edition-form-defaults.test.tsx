import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { mockUseQuery } from '../../../../mocks/convex';
import { render } from '../../../../utils/render';
import { EditionForm } from '@/components/admin/newsletter/edition-form';

const FILLED = {
  title: 'Edición',
  previewText: '',
  tipOfTheWeek: { title: 'El método STAR', content: 'Contenido' },
  featuredResource: { title: 'Recurso', description: 'Desc', url: 'https://www.toptech.es/r', type: 'tool' as const },
  motivationalQuote: { quote: 'Cita', author: 'Laura' },
};

beforeEach(() => {
  mockUseQuery.mockReturnValue({ recipients: 10, bySegment: {} });
});

function renderForm(initialData: Partial<typeof FILLED> & Record<string, unknown> = FILLED) {
  const onSave = vi.fn().mockResolvedValue(undefined);
  const utils = render(<EditionForm initialData={initialData} onSave={onSave} onPreview={vi.fn()} isSaving={false} />);
  return { onSave, ...utils };
}

describe('EditionForm defaults', () => {
  it('goes to everyone, now, with Send as the one primary action', () => {
    const { container } = renderForm();

    expect(screen.getByRole('button', { name: /audience\.all/ })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('button', { name: 'schedule.now' })).toHaveAttribute('aria-pressed', 'true');
    expect(container.querySelector('input[type="datetime-local"]')).toBeNull();
    expect(screen.getByRole('button', { name: 'actions.sendNow' })).toBeEnabled();
    expect(screen.queryByRole('button', { name: 'actions.schedule' })).toBeNull();
  });

  it('switches the primary action to Schedule once "later" is picked and a date is set', async () => {
    const user = userEvent.setup();
    const { container, onSave } = renderForm();

    await user.click(screen.getByRole('button', { name: 'schedule.later' }));
    expect(screen.queryByRole('button', { name: 'actions.sendNow' })).toBeNull();
    const schedule = screen.getByRole('button', { name: 'actions.schedule' });
    expect(schedule).toBeDisabled();

    const input = container.querySelector<HTMLInputElement>('input[type="datetime-local"]')!;
    await user.type(input, '2030-01-02T09:00');
    await user.click(schedule);

    await waitFor(() =>
      expect(onSave).toHaveBeenCalledWith(
        expect.objectContaining({ scheduledFor: new Date('2030-01-02T09:00').getTime() }),
        'schedule',
      ),
    );
  });

  it('keeps the inbox text folded and infers it from the tip title when left empty', async () => {
    const user = userEvent.setup();
    const { onSave } = renderForm();

    expect(screen.queryByLabelText('previewText.label')).toBeNull();
    await user.click(screen.getByRole('button', { name: 'actions.saveDraft' }));

    await waitFor(() =>
      expect(onSave).toHaveBeenCalledWith(expect.objectContaining({ previewText: 'El método STAR' }), 'draft'),
    );
  });

  it('shows a saved inbox text and keeps it', async () => {
    const user = userEvent.setup();
    const { onSave } = renderForm({ ...FILLED, previewText: 'Esta semana' });

    expect(screen.getByLabelText('previewText.label')).toHaveValue('Esta semana');
    await user.click(screen.getByRole('button', { name: 'actions.saveDraft' }));
    await waitFor(() =>
      expect(onSave).toHaveBeenCalledWith(expect.objectContaining({ previewText: 'Esta semana' }), 'draft'),
    );
  });

  it('cuts only the inbox text it infers from a long tip title', async () => {
    const user = userEvent.setup();
    const longTitle = 'T'.repeat(130);
    const { onSave } = renderForm({ ...FILLED, tipOfTheWeek: { title: longTitle, content: 'Contenido' } });

    await user.click(screen.getByRole('button', { name: 'actions.saveDraft' }));
    await waitFor(() =>
      expect(onSave).toHaveBeenCalledWith(expect.objectContaining({ previewText: 'T'.repeat(100) }), 'draft'),
    );
  });

  it('keeps an inbox text of up to 150 characters as written', async () => {
    const user = userEvent.setup();
    const written = 'E'.repeat(140);
    const { onSave } = renderForm({ ...FILLED, previewText: written });

    expect(screen.getByLabelText('previewText.label')).toHaveAttribute('maxlength', '150');
    await user.click(screen.getByRole('button', { name: 'actions.saveDraft' }));
    await waitFor(() =>
      expect(onSave).toHaveBeenCalledWith(expect.objectContaining({ previewText: written }), 'draft'),
    );
  });

  it('adds an optional section only on request and drops it again', async () => {
    const user = userEvent.setup();
    const { onSave } = renderForm();

    expect(screen.queryByLabelText('communityContent.label')).toBeNull();
    await user.click(screen.getByRole('button', { name: /sections\.community/ }));
    await user.type(screen.getByLabelText('communityContent.label'), 'Logro');
    await user.click(screen.getByRole('button', { name: /sections\.cta/ }));
    const cta = screen.getByRole('group', { name: 'sections.cta' });
    await user.click(within(cta).getByRole('button', { name: 'removeSection' }));

    await user.click(screen.getByRole('button', { name: 'actions.saveDraft' }));
    await waitFor(() =>
      expect(onSave).toHaveBeenCalledWith(
        expect.objectContaining({ communityHighlight: { content: 'Logro' }, ctaSection: undefined }),
        'draft',
      ),
    );
  });
});
