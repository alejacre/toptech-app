import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen } from '@testing-library/react';

vi.mock('next-intl', () => ({
  useTranslations: () => (key: string) => key,
}));

import { ImprovedResponseSection } from '@/app/[locale]/(app)/mock-interview/_components/result-sections/improved-response-section';
import { ImprovementsSection } from '@/app/[locale]/(app)/mock-interview/_components/result-sections/improvements-section';

const original = Object.getOwnPropertyDescriptor(navigator, 'clipboard');

function stubClipboard(writeText: () => Promise<void>): void {
  Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
}

/** Click, then let the clipboard promise settle and React commit whatever the handler set. */
async function clickAndSettle(element: HTMLElement): Promise<void> {
  fireEvent.click(element);
  await act(() => new Promise((resolve) => setTimeout(resolve, 0)));
}

const improvements = [
  { category: 'Impact', tip: 'Quantify the result you delivered', original: 'I helped', improved: 'I cut costs 20%' },
];

describe('mock interview result copy buttons', () => {
  afterEach(() => {
    if (original) Object.defineProperty(navigator, 'clipboard', original);
    else Reflect.deleteProperty(navigator, 'clipboard');
  });

  it('confirms the improved response only after the clipboard accepts it', async () => {
    stubClipboard(() => Promise.resolve());
    render(<ImprovedResponseSection improvedResponse="Model answer" />);

    fireEvent.click(screen.getByRole('button', { name: /copyButton/ }));

    expect(await screen.findByText('copied')).toBeInTheDocument();
  });

  it('does not claim the improved response was copied when the clipboard refuses', async () => {
    const writeText = vi.fn(() => Promise.reject(new Error('NotAllowedError')));
    stubClipboard(writeText);
    render(<ImprovedResponseSection improvedResponse="Model answer" />);

    await clickAndSettle(screen.getByRole('button', { name: /copyButton/ }));

    expect(writeText).toHaveBeenCalled();
    expect(screen.queryByText('copied')).not.toBeInTheDocument();
  });

  it('marks an improvement as copied once the clipboard accepts it', async () => {
    const writeText = vi.fn(() => Promise.resolve());
    stubClipboard(writeText);
    const { container } = render(<ImprovementsSection improvements={improvements} />);

    await clickAndSettle(screen.getByRole('button', { name: 'copy' }));

    expect(writeText).toHaveBeenCalledWith('I cut costs 20%');
    expect(container.querySelector('.lucide-check')).not.toBeNull();
  });

  it('does not mark an improvement as copied when the clipboard refuses', async () => {
    const writeText = vi.fn(() => Promise.reject(new Error('NotAllowedError')));
    stubClipboard(writeText);
    const { container } = render(<ImprovementsSection improvements={improvements} />);

    await clickAndSettle(screen.getByRole('button', { name: 'copy' }));

    expect(writeText).toHaveBeenCalledWith('I cut costs 20%');
    expect(container.querySelector('.lucide-check')).toBeNull();
  });
});
