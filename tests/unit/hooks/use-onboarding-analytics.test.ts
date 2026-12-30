import { createElement, StrictMode, type PropsWithChildren } from 'react';
import { act, renderHook } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const captureEvent = vi.fn();

vi.mock('@/hooks/use-posthog-capture', () => ({
  usePostHogCapture: () => ({ captureEvent, locale: 'es' }),
}));

import { useOnboardingAnalytics } from '@/app/[locale]/(app)/onboarding/_components/use-onboarding-analytics';

function StrictModeWrapper({ children }: PropsWithChildren) {
  return createElement(StrictMode, null, children);
}

describe('useOnboardingAnalytics', () => {
  beforeEach(() => {
    captureEvent.mockReset();
  });

  it('emits only the stable onboarding start properties', () => {
    const { result } = renderHook(() => useOnboardingAnalytics());

    act(() => result.current.started('new'));

    expect(captureEvent).toHaveBeenCalledWith('onboarding_started', { source: 'new' });
  });

  it('deduplicates the same logical event across StrictMode rerenders', () => {
    const { result, rerender } = renderHook(() => useOnboardingAnalytics(), { wrapper: StrictModeWrapper });

    act(() => result.current.stepStarted({ step: 'quick_question', mode: 'quick', step_index: 1, step_total: 3 }));
    rerender();
    act(() => result.current.stepStarted({ step: 'quick_question', mode: 'quick', step_index: 1, step_total: 3 }));

    expect(captureEvent).toHaveBeenCalledTimes(1);
  });

  it('keeps repeated question steps distinct by index', () => {
    const { result } = renderHook(() => useOnboardingAnalytics());

    act(() => {
      result.current.stepCompleted({
        step: 'aspirations_question',
        mode: 'interview',
        step_index: 1,
        step_total: 3,
        outcome: 'answered',
      });
      result.current.stepCompleted({
        step: 'aspirations_question',
        mode: 'interview',
        step_index: 2,
        step_total: 3,
        outcome: 'answered',
      });
    });

    expect(captureEvent).toHaveBeenCalledTimes(2);
  });

  it('does not accept or emit an error message', () => {
    const { result } = renderHook(() => useOnboardingAnalytics());

    act(() => result.current.error({ step: 'profile_generation', mode: 'quick' }));

    expect(captureEvent).toHaveBeenCalledWith('onboarding_error', {
      step: 'profile_generation',
      mode: 'quick',
    });
  });

  it('captures completion outcome without job data', () => {
    const { result } = renderHook(() => useOnboardingAnalytics());

    act(() => result.current.completed('interview', 'skipped'));

    expect(captureEvent).toHaveBeenCalledWith('onboarding_completed', {
      mode: 'interview',
      first_job: 'skipped',
    });
  });
});
