'use client';

import { useCallback, useMemo, useRef } from 'react';
import { usePostHogCapture } from '@/hooks/use-posthog-capture';

export type OnboardingMode = 'quick' | 'interview';

export type OnboardingTelemetryStep =
  | 'mode_selection'
  | 'quick_question'
  | 'opening_question'
  | 'follow_up_generation'
  | 'follow_up_question'
  | 'profile_generation'
  | 'aspirations_question'
  | 'first_job';

type StepProperties = {
  step: OnboardingTelemetryStep;
  mode?: OnboardingMode;
  step_index?: number;
  step_total?: number;
};

type StepOutcome = 'selected' | 'answered' | 'generated' | 'added' | 'skipped';

export interface OnboardingAnalytics {
  started: (source: 'new' | 'redo') => void;
  modeSelected: (mode: OnboardingMode) => void;
  stepStarted: (properties: StepProperties) => void;
  stepCompleted: (properties: StepProperties & { outcome: StepOutcome }) => void;
  skipped: () => void;
  error: (properties: StepProperties) => void;
  completed: (mode: OnboardingMode, firstJob: 'added' | 'skipped') => void;
}

function stepKey(prefix: string, properties: StepProperties): string {
  return [
    prefix,
    properties.mode ?? 'unknown',
    properties.step,
    properties.step_index ?? 'single',
    properties.step_total ?? 'single',
  ].join(':');
}

/**
 * Typed onboarding telemetry. The API intentionally accepts only enumerated,
 * non-sensitive properties so answers, question text, emails, and errors cannot
 * accidentally be sent to PostHog.
 */
export function useOnboardingAnalytics(): OnboardingAnalytics {
  const { captureEvent } = usePostHogCapture();
  const capturedKeys = useRef(new Set<string>());

  const captureOnce = useCallback(
    (key: string, event: string, properties?: Record<string, unknown>) => {
      if (capturedKeys.current.has(key)) return;
      capturedKeys.current.add(key);
      captureEvent(event, properties);
    },
    [captureEvent],
  );

  return useMemo(
    () => ({
      started: (source: 'new' | 'redo') => captureOnce(`started:${source}`, 'onboarding_started', { source }),
      modeSelected: (mode: OnboardingMode) => captureOnce(`mode:${mode}`, 'onboarding_mode_selected', { mode }),
      stepStarted: (properties: StepProperties) =>
        captureOnce(stepKey('step_started', properties), 'onboarding_step_started', properties),
      stepCompleted: (properties: StepProperties & { outcome: StepOutcome }) =>
        captureOnce(stepKey('step_completed', properties), 'onboarding_step_completed', properties),
      skipped: () => captureOnce('onboarding_skipped', 'onboarding_skipped', { step: 'mode_selection' }),
      error: (properties: StepProperties) => captureOnce(stepKey('error', properties), 'onboarding_error', properties),
      completed: (mode: OnboardingMode, firstJob: 'added' | 'skipped') =>
        captureOnce('onboarding_completed', 'onboarding_completed', {
          mode,
          first_job: firstJob,
        }),
    }),
    [captureOnce],
  );
}
