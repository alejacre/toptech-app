import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { getFunctionName } from 'convex/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const { action, mockUseQuery } = vi.hoisted(() => ({ action: vi.fn(), mockUseQuery: vi.fn() }));
vi.mock('convex/react', async (importOriginal) => {
  const actual = await importOriginal<typeof import('convex/react')>();
  return {
    ...actual,
    useQuery: (...args: unknown[]) => mockUseQuery(...args),
    useConvex: () => ({ action }),
  };
});

import { AsrQualitySection } from '@/components/admin/asr-quality-section';

beforeEach(() => {
  action.mockReset();
  action.mockResolvedValue(undefined);
  mockUseQuery.mockImplementation(((ref: unknown) => {
    switch (getFunctionName(ref as never)) {
      case 'admin:getAsrStats':
        return { latencyMs: { p50: 120, p99: 900 }, fallbackRatePct: 4, voiceSessions: 25, whisperSessions: 24 };
      case 'asrEvalQueries:getEvalResults':
        return {
          meanWer: 0.081,
          evaluatedCount: 2,
          sampleCount: 2,
          samples: [{ id: 's1', label: 'Muestra 1', locale: 'es', latencyMs: 300, wer: 0.05, error: null }],
        };
      default:
        return undefined;
    }
  }) as never);
});

describe('AsrQualitySection', () => {
  it('shows the voice quality as one line of four numbers, mean WER included', () => {
    render(<AsrQualitySection />);
    const kpis = screen.getByRole('list', { name: 'title' });
    const items = within(kpis).getAllByRole('listitem');
    expect(items).toHaveLength(4);
    expect(items[2]).toHaveTextContent('4%');
    expect(items[3]).toHaveTextContent(/8,1\s%/);
  });

  it('shows one line instead of zeros before the first voice session', () => {
    mockUseQuery.mockImplementation(((ref: unknown) =>
      getFunctionName(ref as never) === 'admin:getAsrStats'
        ? { latencyMs: { p50: 0, p99: 0 }, fallbackRatePct: 0, voiceSessions: 0, whisperSessions: 0 }
        : undefined) as never);
    render(<AsrQualitySection />);
    expect(screen.getByText('empty')).toBeInTheDocument();
    expect(screen.queryByRole('list')).not.toBeInTheDocument();
  });

  it('keeps the per-sample results one click away', async () => {
    const user = userEvent.setup();
    render(<AsrQualitySection />);
    expect(screen.getByText('Muestra 1')).not.toBeVisible();
    await user.click(screen.getByText('showSamples'));
    expect(screen.getByText('Muestra 1')).toBeVisible();
  });

  it('runs the offline eval from its action', async () => {
    const user = userEvent.setup();
    render(<AsrQualitySection />);
    await user.click(screen.getByRole('button', { name: 'runEval' }));
    expect(action).toHaveBeenCalledTimes(1);
  });
});
