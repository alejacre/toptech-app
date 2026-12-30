// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';
import {
  applyOnboardingAction,
  createFollowUpCompletionAction,
  getStepTelemetry,
  trackOnboardingAction,
  type OnboardingState,
} from '@/app/[locale]/(app)/onboarding/_components/use-onboarding-wizard';
import type { OnboardingAnalytics } from '@/app/[locale]/(app)/onboarding/_components/use-onboarding-analytics';

function makeState(overrides: Partial<OnboardingState> = {}): OnboardingState {
  return {
    step: 'modeSelection',
    mode: null,
    allResponses: [],
    followUpQuestions: [],
    currentFollowUpIndex: 0,
    quickModeAnswers: {},
    currentQuickIndex: 0,
    aspirationAnswers: {},
    currentAspirationIndex: 0,
    error: null,
    ...overrides,
  };
}

function makeAnalytics(): OnboardingAnalytics {
  return {
    started: vi.fn(),
    modeSelected: vi.fn(),
    stepStarted: vi.fn(),
    stepCompleted: vi.fn(),
    skipped: vi.fn(),
    error: vi.fn(),
    completed: vi.fn(),
  };
}

describe('onboarding telemetry mapping', () => {
  it('maps repeated questions to one-based indexed steps', () => {
    const state = makeState({
      step: 'followUp',
      mode: 'interview',
      currentFollowUpIndex: 1,
      followUpQuestions: [
        { question: 'sensitive question one', placeholder: '' },
        { question: 'sensitive question two', placeholder: '' },
      ],
    });

    expect(getStepTelemetry(state)).toEqual({
      step: 'follow_up_question',
      mode: 'interview',
      step_index: 2,
      step_total: 2,
    });
  });

  it('does not propagate answer values into completed-step properties', () => {
    const analytics = makeAnalytics();
    const state = makeState({ step: 'quickMode', mode: 'quick', currentQuickIndex: 0 });

    trackOnboardingAction(analytics, state, {
      type: 'QUICK_ANSWER',
      questionId: 'role',
      value: 'private selected value',
    });

    expect(analytics.stepCompleted).toHaveBeenCalledWith({
      step: 'quick_question',
      mode: 'quick',
      step_index: 1,
      step_total: expect.any(Number),
      outcome: 'answered',
    });
    expect(JSON.stringify(vi.mocked(analytics.stepCompleted).mock.calls)).not.toContain('private selected value');
  });

  it('does not propagate exception text into error properties', () => {
    const analytics = makeAnalytics();
    const state = makeState({ step: 'generatingProfile', mode: 'interview' });

    trackOnboardingAction(analytics, state, {
      type: 'ERROR',
      error: 'private API response',
    });

    expect(analytics.error).toHaveBeenCalledWith({
      step: 'profile_generation',
      mode: 'interview',
    });
    expect(JSON.stringify(vi.mocked(analytics.error).mock.calls)).not.toContain('private API response');
  });

  it('records the optional first-job outcome and completes the flow', () => {
    const analytics = makeAnalytics();
    const state = makeState({ step: 'addFirstJob', mode: 'quick' });

    trackOnboardingAction(analytics, state, { type: 'SKIP_JOB' });

    expect(analytics.stepCompleted).toHaveBeenCalledWith({
      step: 'first_job',
      mode: 'quick',
      outcome: 'skipped',
    });
    expect(analytics.completed).toHaveBeenCalledWith('quick', 'skipped');
  });

  it('records a failed first job without completing the onboarding', () => {
    const analytics = makeAnalytics();
    const state = makeState({ step: 'addFirstJob', mode: 'quick' });

    trackOnboardingAction(analytics, state, { type: 'JOB_ADD_FAILED' });

    expect(analytics.error).toHaveBeenCalledWith({
      step: 'first_job',
      mode: 'quick',
    });
    expect(analytics.stepCompleted).not.toHaveBeenCalled();
    expect(analytics.completed).not.toHaveBeenCalled();
  });

  it('attributes an immediate asynchronous error to the advanced step', () => {
    const analytics = makeAnalytics();
    let state = makeState({ step: 'opening', mode: 'interview' });

    state = applyOnboardingAction(
      state,
      {
        type: 'OPENING_SUBMITTED',
        response: 'private response',
        responseMethod: 'text',
      },
      analytics,
    );
    applyOnboardingAction(state, { type: 'ERROR', error: 'private API response' }, analytics);

    expect(analytics.error).toHaveBeenCalledWith({
      step: 'follow_up_generation',
      mode: 'interview',
    });
  });

  it('turns empty follow-up results into an attributed error', () => {
    const analytics = makeAnalytics();
    const state = makeState({ step: 'generatingFollowUps', mode: 'interview' });
    const action = createFollowUpCompletionAction({ questions: [] }, 'Unable to generate questions');

    const nextState = applyOnboardingAction(state, action, analytics);

    expect(nextState).toMatchObject({
      step: 'error',
      error: 'Unable to generate questions',
      followUpQuestions: [],
    });
    expect(analytics.error).toHaveBeenCalledWith({
      step: 'follow_up_generation',
      mode: 'interview',
    });
    expect(analytics.stepCompleted).not.toHaveBeenCalled();
    expect(analytics.stepStarted).not.toHaveBeenCalled();
  });

  it('emits no analytics for BACK and RESET navigation (event vocabulary unchanged)', () => {
    const analytics = makeAnalytics();
    const state = makeState({ step: 'quickMode', mode: 'quick', currentQuickIndex: 2 });

    applyOnboardingAction(state, { type: 'BACK' }, analytics);
    applyOnboardingAction(makeState({ step: 'error', mode: 'quick', error: 'x' }), { type: 'RESET' }, analytics);

    for (const fn of Object.values(analytics)) expect(fn).not.toHaveBeenCalled();
  });

  it('filters malformed follow-ups before starting indexed steps', () => {
    const action = createFollowUpCompletionAction(
      {
        questions: [null, { question: '' }, { question: 'A valid question', placeholder: 'Answer here' }],
      },
      'Unable to generate questions',
    );

    expect(action).toEqual({
      type: 'FOLLOWUPS_READY',
      questions: [{ question: 'A valid question', placeholder: 'Answer here' }],
    });
  });
});
