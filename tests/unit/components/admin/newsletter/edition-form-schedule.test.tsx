import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { mockUseQuery } from '../../../../mocks/convex';
import { render } from '../../../../utils/render';
import { EditionForm } from '@/components/admin/newsletter/edition-form';

// 3 Nov 2026 09:30 UTC is 10:30 in Madrid (CET, UTC+1).
const SCHEDULED_FOR = Date.UTC(2026, 10, 3, 9, 30);

const FILLED = {
  title: 'Edición',
  previewText: 'Preview',
  tipOfTheWeek: { title: 'Tip', content: 'Contenido' },
  featuredResource: { title: 'Recurso', description: 'Desc', url: 'https://www.toptech.es/r', type: 'tool' as const },
  motivationalQuote: { quote: 'Cita', author: 'Laura' },
  scheduledFor: SCHEDULED_FOR,
};

const originalTz = process.env.TZ;

beforeAll(() => {
  process.env.TZ = 'Europe/Madrid';
});

afterAll(() => {
  process.env.TZ = originalTz;
});

beforeEach(() => {
  mockUseQuery.mockReturnValue({ recipients: 10, bySegment: {} });
});

describe('EditionForm schedule', () => {
  it('opens a scheduled edition on "later", shows the date in local time and saves it back unchanged', async () => {
    const user = userEvent.setup();
    const onSave = vi.fn().mockResolvedValue(undefined);
    const { container } = render(
      <EditionForm initialData={FILLED} onSave={onSave} onPreview={vi.fn()} isSaving={false} />,
    );

    expect(screen.getByRole('button', { name: 'schedule.later' })).toHaveAttribute('aria-pressed', 'true');
    const input = container.querySelector<HTMLInputElement>('input[type="datetime-local"]');
    expect(input?.value).toBe('2026-11-03T10:30');

    await user.click(screen.getByRole('button', { name: 'actions.saveDraft' }));

    await waitFor(() =>
      expect(onSave).toHaveBeenCalledWith(expect.objectContaining({ scheduledFor: SCHEDULED_FOR }), 'draft'),
    );
  });

  it('asks for the date, labelled, only when sending later', async () => {
    const user = userEvent.setup();
    render(
      <EditionForm
        initialData={{ ...FILLED, scheduledFor: undefined }}
        onSave={vi.fn()}
        onPreview={vi.fn()}
        isSaving={false}
      />,
    );

    expect(screen.queryByLabelText('schedule.dateLabel')).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'schedule.later' }));
    expect(screen.getByLabelText('schedule.dateLabel')).toBeInTheDocument();
  });
});
