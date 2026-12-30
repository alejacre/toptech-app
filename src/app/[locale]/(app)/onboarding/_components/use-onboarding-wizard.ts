'use client';

import { useReducer, useCallback, useState, useRef, useEffect, useMemo } from 'react';
import { useMutation, useQuery } from 'convex/react';
import { useLocale, useTranslations } from 'next-intl';
import { api } from '../../../../../../convex/_generated/api';
import { Id } from '../../../../../../convex/_generated/dataModel';
import { useAiJob } from '@/hooks/use-ai-job';
import { useErrorReporter } from '@/hooks/use-error-reporter';
import { AI_REFUSALS } from '@/lib/constants/ai-job-errors';
import { aiJobErrorKey } from '@/lib/utils/ai-job-error-copy';
import { DRAFT_STEPS, type OnboardingDraft, type OnboardingDraftStep } from '@/lib/onboarding/draft';
import type { InterviewQuestion } from '@/lib/ai/prompts/mock-interview/types';
import { ONBOARDING_OPENING_QUESTION, getOnboardingOpeningQuestion } from '@/lib/ai/prompts/onboarding-prompts';
import { buildOnboardingProfileUpsert, parseFollowUpQuestions } from '@/lib/onboarding/profile-upsert';
import { QUICK_QUESTIONS, ASPIRATION_QUESTIONS } from './onboarding-questions';
import type { OnboardingAnalytics, OnboardingMode, OnboardingTelemetryStep } from './use-onboarding-analytics';

// State
type OnboardingStep =
  | 'modeSelection'
  | 'quickMode'
  | 'opening'
  | 'generatingFollowUps'
  | 'followUp'
  | 'generatingProfile'
  | 'aspirations'
  | 'addFirstJob'
  | 'complete'
  | 'error';

interface FollowUpQuestion {
  question: string;
  placeholder: string;
}

export interface OnboardingState {
  step: OnboardingStep;
  mode: 'quick' | 'interview' | null;
  allResponses: Array<{ question: string; response: string; responseMethod: string }>;
  followUpQuestions: FollowUpQuestion[];
  currentFollowUpIndex: number;
  quickModeAnswers: Record<string, string>;
  currentQuickIndex: number;
  aspirationAnswers: Record<string, string>;
  currentAspirationIndex: number;
  error: string | null;
}

export type OnboardingAction =
  | { type: 'SELECT_MODE'; mode: 'quick' | 'interview' }
  | { type: 'QUICK_ANSWER'; questionId: string; value: string }
  | { type: 'OPENING_SUBMITTED'; response: string; responseMethod: string; question?: string }
  | { type: 'FOLLOWUPS_READY'; questions: FollowUpQuestion[] }
  | { type: 'FOLLOWUP_SUBMITTED'; response: string; responseMethod: string }
  | { type: 'PROFILE_COMPLETE' }
  | { type: 'ASPIRATION_ANSWER'; questionId: string; value: string }
  | { type: 'JOB_ADDED' }
  | { type: 'JOB_ADD_FAILED' }
  | { type: 'SKIP_JOB' }
  | { type: 'BACK' }
  | { type: 'RESET' }
  | { type: 'RESTORE_DRAFT'; draft: OnboardingDraft }
  | { type: 'RETRY_PROFILE' }
  | { type: 'ERROR'; error: string };

const initialState: OnboardingState = {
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
};

function reducer(state: OnboardingState, action: OnboardingAction): OnboardingState {
  switch (action.type) {
    case 'SELECT_MODE':
      return {
        ...state,
        mode: action.mode,
        step: action.mode === 'quick' ? 'quickMode' : 'opening',
        error: null,
      };

    case 'QUICK_ANSWER': {
      const updatedAnswers = { ...state.quickModeAnswers, [action.questionId]: action.value };
      const isLast = state.currentQuickIndex >= QUICK_QUESTIONS.length - 1;
      return {
        ...state,
        quickModeAnswers: updatedAnswers,
        currentQuickIndex: isLast ? state.currentQuickIndex : state.currentQuickIndex + 1,
        // No AI wait mid-flow: the profile is generated once, after the aspirations.
        step: isLast ? 'aspirations' : 'quickMode',
        currentAspirationIndex: isLast ? 0 : state.currentAspirationIndex,
      };
    }

    case 'OPENING_SUBMITTED':
      return {
        ...state,
        step: 'generatingFollowUps',
        allResponses: [
          {
            question: action.question ?? ONBOARDING_OPENING_QUESTION,
            response: action.response,
            responseMethod: action.responseMethod,
          },
        ],
        error: null,
      };

    case 'FOLLOWUPS_READY':
      return {
        ...state,
        step: 'followUp',
        followUpQuestions: action.questions,
        currentFollowUpIndex: 0,
      };

    case 'FOLLOWUP_SUBMITTED':
      return handleFollowUpSubmitted(state, action);

    case 'PROFILE_COMPLETE':
      return { ...state, step: 'addFirstJob', error: null };

    case 'RETRY_PROFILE':
      // Every answer is kept; only the generation runs again.
      return state.step === 'error' && state.mode ? { ...state, step: 'generatingProfile', error: null } : state;

    case 'ASPIRATION_ANSWER': {
      const updatedAspirations = { ...state.aspirationAnswers, [action.questionId]: action.value };
      const isLastAspiration = state.currentAspirationIndex >= ASPIRATION_QUESTIONS.length - 1;
      return {
        ...state,
        aspirationAnswers: updatedAspirations,
        currentAspirationIndex: isLastAspiration ? state.currentAspirationIndex : state.currentAspirationIndex + 1,
        step: isLastAspiration ? 'generatingProfile' : 'aspirations',
      };
    }

    case 'JOB_ADDED':
    case 'SKIP_JOB':
      return { ...state, step: 'complete', error: null };

    case 'JOB_ADD_FAILED':
      return state;

    case 'BACK':
      return handleBack(state);

    case 'RESET':
      return initialState;

    case 'RESTORE_DRAFT':
      // Interview free text is never in the draft; the hook only restores an
      // interview draft at the first-job step (see isResumableDraft).
      return {
        ...initialState,
        mode: action.draft.mode,
        step: action.draft.step,
        quickModeAnswers: action.draft.quickModeAnswers,
        aspirationAnswers: action.draft.aspirationAnswers,
        currentQuickIndex: action.draft.currentQuickIndex,
        currentAspirationIndex: action.draft.currentAspirationIndex,
      };

    case 'ERROR':
      return { ...state, step: 'error', error: action.error };

    default:
      return state;
  }
}

/**
 * Whether BACK would change the state. Drives the Back button visibility.
 *
 * Rule: BACK only moves within the current question set (quick questions,
 * AI follow-ups, aspirations) and never crosses a set boundary backwards:
 * - followUp[0] -> opening is blocked because the follow-up questions were
 *   generated from the opening answer; changing it would invalidate them.
 * - aspirations[0] -> the last quick question is allowed: the profile is only
 *   generated after the aspirations. In interview mode it stays blocked, so a
 *   follow-up answer is never silently dropped.
 * - quickMode[0] / opening -> modeSelection is blocked so the mode choice is
 *   not silently dropped; starting over is an explicit RESET.
 * Steps without an index (loading, addFirstJob, complete, error) never go back.
 */
export function canGoBack(state: OnboardingState): boolean {
  switch (state.step) {
    case 'quickMode':
      return state.currentQuickIndex > 0;
    case 'followUp':
      return state.currentFollowUpIndex > 0;
    case 'aspirations':
      return state.currentAspirationIndex > 0 || state.mode === 'quick';
    default:
      return false;
  }
}

function handleBack(state: OnboardingState): OnboardingState {
  if (!canGoBack(state)) return state;

  switch (state.step) {
    case 'quickMode':
      // Answers are kept so the previous choice renders highlighted; a new
      // QUICK_ANSWER for that id overwrites it and advances again.
      return { ...state, currentQuickIndex: state.currentQuickIndex - 1 };
    case 'followUp':
      // Follow-up responses are appended per submit, so revisiting a question
      // must drop the response recorded for it (it is re-appended on submit).
      return {
        ...state,
        currentFollowUpIndex: state.currentFollowUpIndex - 1,
        allResponses: state.allResponses.slice(0, -1),
      };
    case 'aspirations':
      if (state.currentAspirationIndex === 0) {
        return { ...state, step: 'quickMode', currentQuickIndex: QUICK_QUESTIONS.length - 1 };
      }
      return { ...state, currentAspirationIndex: state.currentAspirationIndex - 1 };
    default:
      return state;
  }
}

function handleFollowUpSubmitted(
  state: OnboardingState,
  action: Extract<OnboardingAction, { type: 'FOLLOWUP_SUBMITTED' }>,
): OnboardingState {
  const currentQuestion = state.followUpQuestions[state.currentFollowUpIndex];
  const updatedResponses = [
    ...state.allResponses,
    {
      question: currentQuestion?.question ?? '',
      response: action.response,
      responseMethod: action.responseMethod,
    },
  ];
  const isLastQuestion = state.currentFollowUpIndex >= state.followUpQuestions.length - 1;

  return {
    ...state,
    allResponses: updatedResponses,
    step: isLastQuestion ? 'aspirations' : 'followUp',
    currentAspirationIndex: isLastQuestion ? 0 : state.currentAspirationIndex,
    currentFollowUpIndex: isLastQuestion ? state.currentFollowUpIndex : state.currentFollowUpIndex + 1,
  };
}

// Progress helpers
export function getProgressInfo(state: OnboardingState): { current: number; total: number } {
  const aspirationTotal = ASPIRATION_QUESTIONS.length;

  if (state.mode === 'quick') {
    const quickTotal = QUICK_QUESTIONS.length;
    const total = quickTotal + aspirationTotal;

    switch (state.step) {
      case 'quickMode':
        return { current: state.currentQuickIndex + 1, total };
      case 'aspirations':
        return { current: quickTotal + state.currentAspirationIndex + 1, total };
      default:
        return { current: total, total };
    }
  }

  // Interview mode. Until the follow-ups exist, count the number the prompt
  // asks for, so the total does not jump from "1 of 4" to "2 of 7".
  const interviewQuestions = 1 + (state.followUpQuestions.length || EXPECTED_FOLLOW_UPS);
  const total = interviewQuestions + aspirationTotal;

  switch (state.step) {
    case 'opening':
    case 'generatingFollowUps':
      return { current: 1, total };
    case 'followUp':
      return { current: 2 + state.currentFollowUpIndex, total };
    case 'aspirations':
      return { current: interviewQuestions + state.currentAspirationIndex + 1, total };
    default:
      return { current: total, total };
  }
}

/** Follow-ups the onboarding prompt asks for ("no more than 3"). */
export const EXPECTED_FOLLOW_UPS = 3;

const STEPS_WITHOUT_PROGRESS: OnboardingStep[] = ['modeSelection', 'addFirstJob', 'complete', 'error'];

type StepTelemetry = {
  step: OnboardingTelemetryStep;
  mode?: OnboardingMode;
  step_index?: number;
  step_total?: number;
};

export function getStepTelemetry(state: OnboardingState): StepTelemetry | null {
  switch (state.step) {
    case 'modeSelection':
      return { step: 'mode_selection' };
    case 'quickMode':
      return {
        step: 'quick_question',
        mode: 'quick',
        step_index: state.currentQuickIndex + 1,
        step_total: QUICK_QUESTIONS.length,
      };
    case 'opening':
      return { step: 'opening_question', mode: 'interview' };
    case 'generatingFollowUps':
      return { step: 'follow_up_generation', mode: 'interview' };
    case 'followUp':
      return {
        step: 'follow_up_question',
        mode: 'interview',
        step_index: state.currentFollowUpIndex + 1,
        step_total: state.followUpQuestions.length,
      };
    case 'generatingProfile':
      return { step: 'profile_generation', mode: state.mode ?? undefined };
    case 'aspirations':
      return {
        step: 'aspirations_question',
        mode: state.mode ?? undefined,
        step_index: state.currentAspirationIndex + 1,
        step_total: ASPIRATION_QUESTIONS.length,
      };
    case 'addFirstJob':
      return { step: 'first_job', mode: state.mode ?? undefined };
    case 'complete':
    case 'error':
      return null;
  }
}

export function trackOnboardingAction(
  analytics: OnboardingAnalytics,
  state: OnboardingState,
  action: OnboardingAction,
): void {
  const currentStep = getStepTelemetry(state);

  switch (action.type) {
    case 'SELECT_MODE':
      analytics.modeSelected(action.mode);
      analytics.stepCompleted({ step: 'mode_selection', mode: action.mode, outcome: 'selected' });
      return;
    case 'QUICK_ANSWER':
    case 'OPENING_SUBMITTED':
    case 'FOLLOWUP_SUBMITTED':
    case 'ASPIRATION_ANSWER':
      if (currentStep) analytics.stepCompleted({ ...currentStep, outcome: 'answered' });
      return;
    case 'FOLLOWUPS_READY':
    case 'PROFILE_COMPLETE':
      if (currentStep) analytics.stepCompleted({ ...currentStep, outcome: 'generated' });
      return;
    case 'JOB_ADDED':
    case 'SKIP_JOB': {
      const firstJob = action.type === 'JOB_ADDED' ? 'added' : 'skipped';
      if (currentStep) analytics.stepCompleted({ ...currentStep, outcome: firstJob });
      if (state.mode) analytics.completed(state.mode, firstJob);
      return;
    }
    case 'JOB_ADD_FAILED':
      if (currentStep) analytics.error(currentStep);
      return;
    case 'ERROR':
      if (currentStep) analytics.error(currentStep);
      return;
    case 'BACK':
    case 'RESET':
    case 'RESTORE_DRAFT':
    case 'RETRY_PROFILE':
      // Navigation only: no analytics event (event names stay unchanged).
      return;
  }
}

/**
 * Interview answers are free text and never stored; before the profile exists
 * there is nothing an interview draft could resume.
 */
function isResumableDraft(mode: OnboardingDraft['mode'], step: OnboardingDraftStep): boolean {
  return mode === 'quick' || step === 'addFirstJob';
}

/**
 * The persistable slice of the wizard state, or null when the current step
 * has nothing worth resuming (mode selection, loading, interview free text,
 * complete, error).
 */
export function toOnboardingDraft(state: OnboardingState): OnboardingDraft | null {
  if (!state.mode) return null;
  const step = DRAFT_STEPS.find((s): s is OnboardingDraftStep => s === state.step);
  if (!step || !isResumableDraft(state.mode, step)) return null;
  return {
    mode: state.mode,
    step,
    quickModeAnswers: state.quickModeAnswers,
    aspirationAnswers: state.aspirationAnswers,
    currentQuickIndex: state.currentQuickIndex,
    currentAspirationIndex: state.currentAspirationIndex,
  };
}

export function applyOnboardingAction(
  state: OnboardingState,
  action: OnboardingAction,
  analytics?: OnboardingAnalytics,
): OnboardingState {
  if (analytics) trackOnboardingAction(analytics, state, action);
  return reducer(state, action);
}

export function createFollowUpCompletionAction(data: Record<string, unknown>, errorMessage: string): OnboardingAction {
  const questions = parseFollowUpQuestions(data);
  return questions.length > 0 ? { type: 'FOLLOWUPS_READY', questions } : { type: 'ERROR', error: errorMessage };
}

/**
 * The routes answer in Spanish whatever the locale, so their `error` text is
 * never shown; only the failed-attempt cap and the rate limit get their own
 * copy.
 */
function apiFailureMessage(status: number, code: unknown, tErrors: (key: string) => string, fallback: string): string {
  if (code === AI_REFUSALS.failedJobCap) return tErrors('jobError.failedJobCap');
  return status === 429 ? tErrors('api.rateLimit') : fallback;
}

export function useOnboardingWizard({
  analytics,
  telemetrySource,
}: {
  analytics: OnboardingAnalytics;
  telemetrySource: 'new' | 'redo' | null;
}) {
  const telemetryEnabled = telemetrySource !== null;
  const [state, reducerDispatch] = useReducer(reducer, initialState);
  const [followUpJobId, setFollowUpJobId] = useState<Id<'aiJobs'> | null>(null);
  const [profileJobId, setProfileJobId] = useState<Id<'aiJobs'> | null>(null);
  const upsertProfile = useMutation(api.onboarding.upsertProfile);
  const saveDraft = useMutation(api.onboarding.saveDraft);
  const clearDraft = useMutation(api.onboarding.clearDraft);
  const draft = useQuery(api.onboarding.getDraft);
  const reportError = useErrorReporter();
  // Draft writes are best effort: a failed one must never block the wizard, so
  // it is reported, not shown.
  const reportDraftError = useCallback(
    (phase: 'draft_save' | 'draft_clear') => (error: unknown) =>
      reportError({ feature: 'onboarding', errorType: 'api_error', error, phase }),
    [reportError],
  );
  const t = useTranslations('onboarding');
  const tErrors = useTranslations('errors');
  const tMessages = useTranslations();
  const locale = useLocale();
  const bottomRef = useRef<HTMLDivElement>(null);
  const stateRef = useRef(state);
  // Keep refs to the latest state for async completion handlers (avoids stale
  // closures). Synced in an effect so render stays pure; the handlers that read
  // them only run after commit.
  const allResponsesRef = useRef(state.allResponses);
  const quickModeAnswersRef = useRef(state.quickModeAnswers);
  const modeRef = useRef(state.mode);
  const aspirationAnswersRef = useRef(state.aspirationAnswers);
  useEffect(() => {
    stateRef.current = state;
    aspirationAnswersRef.current = state.aspirationAnswers;
    allResponsesRef.current = state.allResponses;
    quickModeAnswersRef.current = state.quickModeAnswers;
    modeRef.current = state.mode;
  }, [state]);

  const dispatch = useCallback(
    (action: OnboardingAction) => {
      const currentState = stateRef.current;
      stateRef.current = applyOnboardingAction(currentState, action, telemetryEnabled ? analytics : undefined);
      reducerDispatch(action);
    },
    [analytics, telemetryEnabled],
  );

  // Resume once: the first time the draft query resolves with a row while the
  // wizard is still untouched. Later draft updates are our own writes.
  const restoredDraftRef = useRef(false);
  const [resumedFromDraft, setResumedFromDraft] = useState(false);
  useEffect(() => {
    if (restoredDraftRef.current || draft === undefined) return;
    restoredDraftRef.current = true;
    if (!draft) return;
    if (!isResumableDraft(draft.mode, draft.step)) {
      // Older builds saved interview progress before the profile step; without
      // the free-text answers it can never be finished, so drop it instead.
      clearDraft().catch(reportDraftError('draft_clear'));
    } else if (stateRef.current.step === 'modeSelection') {
      dispatch({ type: 'RESTORE_DRAFT', draft });
      setResumedFromDraft(true);
    }
  }, [draft, dispatch, clearDraft, reportDraftError]);

  // Persist enumerated progress after every step; clear it when the flow ends.
  const lastSavedDraftRef = useRef<string | null>(null);
  useEffect(() => {
    if (!restoredDraftRef.current) return;
    const nextDraft = toOnboardingDraft(state);
    if (nextDraft) {
      const serialized = JSON.stringify(nextDraft);
      if (serialized === lastSavedDraftRef.current) return;
      lastSavedDraftRef.current = serialized;
      saveDraft(nextDraft).catch(reportDraftError('draft_save'));
      return;
    }
    if ((state.step === 'complete' || state.step === 'modeSelection') && lastSavedDraftRef.current !== null) {
      lastSavedDraftRef.current = null;
      clearDraft().catch(reportDraftError('draft_clear'));
    }
  }, [state, saveDraft, clearDraft, reportDraftError]);

  const stepTelemetry = useMemo(() => getStepTelemetry(state), [state]);
  useEffect(() => {
    if (!telemetrySource || !stepTelemetry) return;
    analytics.started(telemetrySource);
    analytics.stepStarted(stepTelemetry);
  }, [analytics, stepTelemetry, telemetrySource]);

  const { current: progressCurrent, total: progressTotal } = getProgressInfo(state);

  // Auto-scroll when new content appears
  useEffect(() => {
    if (
      state.allResponses.length > 0 ||
      state.step === 'followUp' ||
      state.step === 'quickMode' ||
      state.step === 'aspirations'
    ) {
      bottomRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
    }
  }, [
    state.allResponses.length,
    state.step,
    state.currentFollowUpIndex,
    state.currentQuickIndex,
    state.currentAspirationIndex,
  ]);

  // Handle profile job completion
  const handleProfileJobComplete = useCallback(
    async (data: Record<string, unknown>) => {
      try {
        const rawResponses =
          modeRef.current === 'quick'
            ? QUICK_QUESTIONS.map((q) => ({
                question: q.id,
                response: quickModeAnswersRef.current[q.id] ?? '',
                responseMethod: 'text' as const,
              }))
            : allResponsesRef.current;

        await upsertProfile(
          buildOnboardingProfileUpsert({
            result: data,
            rawResponses,
            mode: modeRef.current,
            aspirations: aspirationAnswersRef.current,
          }),
        );

        dispatch({ type: 'PROFILE_COMPLETE' });
      } catch {
        dispatch({ type: 'ERROR', error: t('error.generic') });
      }
      setProfileJobId(null);
    },
    [dispatch, upsertProfile, t],
  );

  useAiJob(followUpJobId, {
    onComplete: (data) => {
      dispatch(createFollowUpCompletionAction(data, t('error.followUps')));
      setFollowUpJobId(null);
    },
    onFail: (error) => {
      dispatch({ type: 'ERROR', error: tMessages(aiJobErrorKey(error, { default: 'onboarding.error.followUps' })) });
      setFollowUpJobId(null);
    },
  });
  const profileJob = useAiJob(profileJobId, {
    onComplete: (data) => {
      handleProfileJobComplete(data).catch(() => {
        dispatch({ type: 'ERROR', error: t('error.generic') });
      });
    },
    onFail: (error) => {
      dispatch({ type: 'ERROR', error: tMessages(aiJobErrorKey(error, { default: 'onboarding.error.profile' })) });
      setProfileJobId(null);
    },
  });

  const currentFollowUpQuestion: InterviewQuestion | null =
    state.step === 'followUp' && state.followUpQuestions[state.currentFollowUpIndex]
      ? {
          id: `onboarding-${state.currentFollowUpIndex + 1}`,
          question: state.followUpQuestions[state.currentFollowUpIndex].question,
          category: '',
          suggestedTime: '1-2 min',
        }
      : null;

  // The profile is generated once, at the end of the questions (quick answers
  // or the interview transcript, plus the aspirations), so nothing waits on AI
  // in the middle of the flow.
  const generateProfile = useCallback(
    async (snapshot: OnboardingState) => {
      const mode = snapshot.mode ?? 'quick';
      const responses =
        mode === 'quick'
          ? QUICK_QUESTIONS.map((q) => ({
              question: q.id,
              response: snapshot.quickModeAnswers[q.id] ?? '',
              responseMethod: 'text' as const,
            }))
          : snapshot.allResponses;

      try {
        const profileRes = await fetch('/api/onboarding/profile', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ responses, mode, locale }),
        });
        const profileData = await profileRes.json();

        if (!profileData.success || !profileData.jobId) {
          dispatch({
            type: 'ERROR',
            error: apiFailureMessage(profileRes.status, profileData.code, tErrors, t('error.profile')),
          });
          return;
        }

        setProfileJobId(profileData.jobId as Id<'aiJobs'>);
      } catch {
        dispatch({ type: 'ERROR', error: t('error.generic') });
      }
    },
    [dispatch, locale, t, tErrors],
  );

  const handleQuickAnswer = useCallback(
    (questionId: string, value: string) => {
      dispatch({ type: 'QUICK_ANSWER', questionId, value });
    },
    [dispatch],
  );

  // The last aspiration moves the reducer to `generatingProfile`, the moment to
  // start the profile job. `dispatch` applies the action to `stateRef`
  // synchronously, so the post-transition state is readable right here.
  const handleAspirationAnswer = useCallback(
    (questionId: string, value: string) => {
      dispatch({ type: 'ASPIRATION_ANSWER', questionId, value });
      const next = stateRef.current;
      if (next.step === 'generatingProfile') void generateProfile(next);
    },
    [dispatch, generateProfile],
  );

  /** After a failed generation: run it again with every answer kept. */
  const retryProfile = useCallback(() => {
    dispatch({ type: 'RETRY_PROFILE' });
    const next = stateRef.current;
    if (next.step === 'generatingProfile') void generateProfile(next);
  }, [dispatch, generateProfile]);

  // Interview mode handlers

  const handleOpeningSubmit = useCallback(
    async (response: string, method: 'voice' | 'text') => {
      dispatch({
        type: 'OPENING_SUBMITTED',
        response,
        responseMethod: method,
        question: getOnboardingOpeningQuestion(locale),
      });

      try {
        const res = await fetch('/api/onboarding/follow-up', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ initialResponse: response, locale }),
        });
        const data = await res.json();

        if (!data.success || !data.jobId) {
          dispatch({ type: 'ERROR', error: apiFailureMessage(res.status, data.code, tErrors, t('error.followUps')) });
          return;
        }

        setFollowUpJobId(data.jobId as Id<'aiJobs'>);
      } catch {
        dispatch({ type: 'ERROR', error: t('error.generic') });
      }
    },
    [dispatch, locale, t, tErrors],
  );

  const handleFollowUpSubmit = useCallback(
    (response: string, method: 'voice' | 'text') => {
      dispatch({ type: 'FOLLOWUP_SUBMITTED', response, responseMethod: method });
    },
    [dispatch],
  );

  // Start over from mode selection without a page reload. Pending AI jobs are
  // detached so a late completion cannot dispatch into the fresh wizard.
  const reset = useCallback(() => {
    setFollowUpJobId(null);
    setProfileJobId(null);
    dispatch({ type: 'RESET' });
  }, [dispatch]);

  const isLoading = state.step === 'generatingFollowUps' || state.step === 'generatingProfile';
  const showProgress = !isLoading && !STEPS_WITHOUT_PROGRESS.includes(state.step);

  return {
    state,
    dispatch,
    reset,
    /** Draft query still resolving; render a neutral loading state meanwhile. */
    isRestoringDraft: draft === undefined,
    resumedFromDraft,
    canGoBack: canGoBack(state),
    bottomRef,
    progressCurrent,
    progressTotal,
    currentFollowUpQuestion,
    handleQuickAnswer,
    handleAspirationAnswer,
    retryProfile,
    handleOpeningSubmit,
    handleFollowUpSubmit,
    isLoading,
    /** Server timestamps of the profile job, for an honest progress state. */
    profileJob,
    showProgress,
  };
}
