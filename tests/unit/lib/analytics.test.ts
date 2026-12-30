// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  track: vi.fn(),
  funnel: vi.fn(),
}));

vi.mock('@vercel/analytics', () => ({ track: mocks.track }));

import { analytics, setFunnelTracker } from '@/lib/analytics';

describe('salary analytics privacy boundary', () => {
  beforeEach(() => {
    mocks.track.mockReset();
    mocks.funnel.mockReset();
    setFunnelTracker(mocks.funnel);
  });

  afterEach(() => {
    setFunnelTracker(null);
  });

  it('records salary lifecycle counts without career-data properties', () => {
    analytics.salaryAnalysisStarted();
    analytics.salaryAnalysisCompleted();

    expect(mocks.track.mock.calls).toEqual([
      ['salary_analysis_started', {}],
      ['salary_analysis_completed', {}],
    ]);
    expect(mocks.funnel.mock.calls).toEqual([
      ['salary', 'started'],
      ['salary', 'completed'],
    ]);
  });
});
