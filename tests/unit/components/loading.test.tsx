import React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, act } from '@testing-library/react';

type MotionProps = React.PropsWithChildren<Record<string, unknown>>;
const MOTION_ONLY = ['initial', 'animate', 'exit', 'transition', 'variants', 'whileHover', 'whileTap'];
function stripMotion(props: Record<string, unknown>) {
  return Object.fromEntries(Object.entries(props).filter(([k]) => !MOTION_ONLY.includes(k)));
}

vi.mock('framer-motion', () => ({
  m: {
    div: ({ children, ...props }: MotionProps) => <div {...stripMotion(props)}>{children}</div>,
    p: ({ children, ...props }: MotionProps) => <p {...stripMotion(props)}>{children}</p>,
  },
  AnimatePresence: ({ children }: React.PropsWithChildren) => <>{children}</>,
}));

// The global next-intl mock has no `raw`; Loading needs it for the rotating
// messages, and `elapsed` must interpolate `{time}` for the timer assertions.
vi.mock('next-intl', () => ({
  useTranslations: () => {
    const t = (key: string, values?: Record<string, unknown>) => (key === 'elapsed' ? `elapsed ${values?.time}` : key);
    t.raw = (key: string) => [`${key} message 1`, `${key} message 2`];
    return t;
  },
  useLocale: () => 'es',
}));

import Loading, { formatElapsed } from '@/components/loading';

describe('formatElapsed', () => {
  it('formats milliseconds as mm:ss and never goes negative', () => {
    expect(formatElapsed(0)).toBe('00:00');
    expect(formatElapsed(65_000)).toBe('01:05');
    expect(formatElapsed(3_599_999)).toBe('59:59');
    expect(formatElapsed(-5_000)).toBe('00:00');
  });
});

describe('Loading', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-01-01T10:00:00Z'));
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('announces real job state in a polite live region', () => {
    render(<Loading variant="salary" status="processing" startedAt={Date.now()} />);
    const status = screen.getByRole('status');
    expect(status).toHaveAttribute('aria-live', 'polite');
    expect(status).toHaveTextContent('status.processing');
    expect(status).toHaveTextContent('expected.salary');
  });

  it('shows only the expected range when the feature has one, not the generic hint too', () => {
    render(<Loading variant="cv" status="processing" />);
    expect(screen.getByText('expected.cv')).toBeInTheDocument();
    expect(screen.queryByText('hint')).not.toBeInTheDocument();
  });

  it('reads as pending before the job exists or while it is queued', () => {
    const { rerender } = render(<Loading variant="cv" />);
    expect(screen.getByRole('status')).toHaveTextContent('status.pending');
    rerender(<Loading variant="cv" status="pending" />);
    expect(screen.getByRole('status')).toHaveTextContent('status.pending');
    expect(screen.queryByText(/status\.processing/)).not.toBeInTheDocument();
  });

  it('ticks the elapsed timer once per second from the server createdAt', () => {
    const startedAt = Date.now() - 65_000;
    render(<Loading variant="cv" status="processing" startedAt={startedAt} />);
    expect(screen.getByText('elapsed 01:05')).toBeInTheDocument();

    act(() => {
      vi.advanceTimersByTime(1_000);
    });
    expect(screen.getByText('elapsed 01:06')).toBeInTheDocument();

    act(() => {
      vi.advanceTimersByTime(60_000);
    });
    expect(screen.getByText('elapsed 02:06')).toBeInTheDocument();
  });

  it('keeps the ticking timer out of the polite announcements', () => {
    render(<Loading variant="cv" status="processing" startedAt={Date.now()} />);
    expect(screen.getByText('elapsed 00:00')).toHaveAttribute('aria-live', 'off');
  });

  it('hides the timer when the job has not been created yet', () => {
    render(<Loading variant="cv" />);
    expect(screen.queryByText(/^elapsed/)).not.toBeInTheDocument();
  });

  it('never fakes progress: no percentage and no progressbar (ADR 0002)', () => {
    const { container } = render(<Loading variant="linkedin" status="processing" startedAt={Date.now()} />);
    act(() => {
      vi.advanceTimersByTime(5_000);
    });
    expect(screen.queryByRole('progressbar')).not.toBeInTheDocument();
    expect(container.textContent).not.toMatch(/\d+\s?%/);
    expect(container.querySelector('[style*="width"]')).toBeNull();
  });

  it('respects reduced motion on the indeterminate bar', () => {
    const { container } = render(<Loading variant="interview" status="processing" />);
    const bar = container.querySelector('.animate-pulse');
    expect(bar).not.toBeNull();
    expect(bar).toHaveClass('motion-reduce:animate-none');
    expect(bar).toHaveClass('bg-accent');
  });

  it('rotates the feature messages and keeps the status in the accessible brand accent', () => {
    render(<Loading variant="coverLetter" status="processing" />);
    expect(screen.getByText(/coverLetter message 1/)).toBeInTheDocument();
    act(() => {
      vi.advanceTimersByTime(2_500);
    });
    expect(screen.getByText(/coverLetter message 2/)).toBeInTheDocument();
    expect(screen.getByText('status.processing')).toHaveClass('text-accent-link');
  });

  it('advances through the messages once and holds on the last one', () => {
    render(<Loading variant="cv" status="processing" />);
    act(() => {
      vi.advanceTimersByTime(2_500);
    });
    expect(screen.getByText(/cv message 2/)).toBeInTheDocument();
    act(() => {
      vi.advanceTimersByTime(30_000);
    });
    expect(screen.getByText(/cv message 2/)).toBeInTheDocument();
    expect(screen.queryByText(/cv message 1/)).not.toBeInTheDocument();
  });

  it('omits the duration hint for features without a known range', () => {
    render(<Loading variant="profile" />);
    expect(screen.queryByText(/expected\./)).not.toBeInTheDocument();
    expect(screen.getByText('hint')).toBeInTheDocument();
  });
});
