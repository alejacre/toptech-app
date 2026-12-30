import React from 'react';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('framer-motion', () => {
  const MOTION_PROPS = ['initial', 'animate', 'exit', 'transition', 'variants', 'whileHover', 'whileTap'];
  const strip = (props: Record<string, unknown>) =>
    Object.fromEntries(Object.entries(props).filter(([k]) => !MOTION_PROPS.includes(k)));
  return {
    m: {
      div: ({ children, ...props }: React.PropsWithChildren<Record<string, unknown>>) => (
        <div {...strip(props)}>{children}</div>
      ),
      button: ({ children, ...props }: React.PropsWithChildren<Record<string, unknown>>) => (
        <button {...strip(props)}>{children}</button>
      ),
    },
  };
});

import { OptionCardQuestion } from '@/app/[locale]/(app)/onboarding/_components/option-card-question';

const OPTIONS = [
  { value: 'a', label: 'Option A' },
  { value: 'b', label: 'Option B' },
  { value: 'c', label: 'Option C' },
];

function pressed(name: string) {
  return screen.getByRole('button', { name }).getAttribute('aria-pressed');
}

describe('OptionCardQuestion', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('highlights the answer owned by the wizard so going back shows the previous choice', () => {
    render(<OptionCardQuestion question="Q" options={OPTIONS} onSelect={vi.fn()} selectedValue="b" />);

    expect(pressed('Option B')).toBe('true');
    expect(pressed('Option A')).toBe('false');
  });

  it('commits the selection once after the feedback delay', () => {
    const onSelect = vi.fn();
    render(<OptionCardQuestion question="Q" options={OPTIONS} onSelect={onSelect} />);

    fireEvent.click(screen.getByRole('button', { name: 'Option A' }));
    expect(pressed('Option A')).toBe('true');
    expect(onSelect).not.toHaveBeenCalled();

    act(() => {
      vi.advanceTimersByTime(350);
    });

    expect(onSelect).toHaveBeenCalledTimes(1);
    expect(onSelect).toHaveBeenCalledWith('a');
  });

  it('lets a second click inside the delay replace the pending answer instead of ignoring it', () => {
    const onSelect = vi.fn();
    render(<OptionCardQuestion question="Q" options={OPTIONS} onSelect={onSelect} />);

    fireEvent.click(screen.getByRole('button', { name: 'Option A' }));
    act(() => {
      vi.advanceTimersByTime(200);
    });
    fireEvent.click(screen.getByRole('button', { name: 'Option C' }));

    expect(pressed('Option C')).toBe('true');
    expect(pressed('Option A')).toBe('false');

    act(() => {
      vi.advanceTimersByTime(349);
    });
    // The first timer would have fired by now; it must have been cancelled.
    expect(onSelect).not.toHaveBeenCalled();

    act(() => {
      vi.advanceTimersByTime(1);
    });
    expect(onSelect).toHaveBeenCalledTimes(1);
    expect(onSelect).toHaveBeenCalledWith('c');
  });

  it('keeps cards enabled after a committed answer so a revisited question can be changed', () => {
    const onSelect = vi.fn();
    render(<OptionCardQuestion question="Q" options={OPTIONS} onSelect={onSelect} selectedValue="a" />);

    for (const name of ['Option A', 'Option B', 'Option C']) {
      expect(screen.getByRole('button', { name })).toBeEnabled();
    }

    fireEvent.click(screen.getByRole('button', { name: 'Option B' }));
    act(() => {
      vi.advanceTimersByTime(350);
    });

    expect(onSelect).toHaveBeenCalledWith('b');
  });

  it('cancels a pending commit when unmounted (e.g. the user pressed Back during the delay)', () => {
    const onSelect = vi.fn();
    const { unmount } = render(<OptionCardQuestion question="Q" options={OPTIONS} onSelect={onSelect} />);

    fireEvent.click(screen.getByRole('button', { name: 'Option A' }));
    unmount();
    act(() => {
      vi.advanceTimersByTime(1000);
    });

    expect(onSelect).not.toHaveBeenCalled();
  });

  it('renders grouped options under their group label and highlights within groups', () => {
    render(
      <OptionCardQuestion
        question="Q"
        grouped
        groupLabels={{ eng: 'Engineering', data: 'Data' }}
        options={[
          { value: 'fe', label: 'Frontend', group: 'eng' },
          { value: 'ds', label: 'Data Scientist', group: 'data' },
        ]}
        onSelect={vi.fn()}
        selectedValue="ds"
      />,
    );

    expect(screen.getByText('Engineering')).toBeInTheDocument();
    expect(screen.getByText('Data')).toBeInTheDocument();
    expect(pressed('Data Scientist')).toBe('true');
    expect(pressed('Frontend')).toBe('false');
  });
});
