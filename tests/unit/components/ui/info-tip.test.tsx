import { describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { InfoTip } from '@/components/ui/info-tip';

vi.mock('next-intl', () => ({ useTranslations: () => (key: string) => key }));

describe('InfoTip', () => {
  it('describes its button and opens on focus, closing with Escape', async () => {
    const user = userEvent.setup();
    render(<InfoTip text="Solo PDF" />);
    const button = screen.getByRole('button', { name: 'moreInfo' });
    expect(button).toHaveAccessibleDescription('Solo PDF');
    expect(screen.getByRole('tooltip')).toHaveClass('hidden');

    await user.tab();
    expect(screen.getByRole('tooltip')).not.toHaveClass('hidden');

    await user.keyboard('{Escape}');
    expect(screen.getByRole('tooltip')).toHaveClass('hidden');
  });

  it('closes with a second tap and with a tap elsewhere', async () => {
    const user = userEvent.setup({ pointerEventsCheck: 0 });
    render(
      <>
        <InfoTip text="Solo PDF" />
        <p>fuera</p>
      </>,
    );
    const button = screen.getByRole('button', { name: 'moreInfo' });
    const tap = (target: Element) => user.pointer({ keys: '[TouchA]', target });

    await tap(button);
    expect(screen.getByRole('tooltip')).not.toHaveClass('hidden');
    await tap(button);
    expect(screen.getByRole('tooltip')).toHaveClass('hidden');
    await tap(button);
    await tap(screen.getByText('fuera'));
    expect(screen.getByRole('tooltip')).toHaveClass('hidden');
  });

  it('keeps Escape from the layer around it while the bubble is open', async () => {
    const user = userEvent.setup();
    const onEscape = vi.fn();
    document.addEventListener('keydown', onEscape, true);
    render(<InfoTip text="Solo PDF" />);
    await user.click(screen.getByRole('button', { name: 'moreInfo' }));
    await user.keyboard('{Escape}');
    expect(onEscape).not.toHaveBeenCalled();
    await user.keyboard('{Escape}');
    expect(onEscape).toHaveBeenCalledTimes(1);
    document.removeEventListener('keydown', onEscape, true);
  });

  it('opens on tap', async () => {
    const user = userEvent.setup();
    render(<InfoTip text="Solo PDF" />);
    await user.click(screen.getByRole('button', { name: 'moreInfo' }));
    expect(screen.getByRole('tooltip')).not.toHaveClass('hidden');
  });
});
