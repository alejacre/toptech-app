// @vitest-environment node
import { describe, expect, it } from 'vitest';
import {
  applyOnboardingAction,
  canGoBack,
  toOnboardingDraft,
  getProgressInfo,
  EXPECTED_FOLLOW_UPS,
  type OnboardingState,
} from '@/app/[locale]/(app)/onboarding/_components/use-onboarding-wizard';
import {
  ASPIRATION_QUESTIONS,
  QUICK_QUESTIONS,
  getProfileSummaryItems,
} from '@/app/[locale]/(app)/onboarding/_components/onboarding-questions';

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

function makeState(overrides: Partial<OnboardingState> = {}): OnboardingState {
  return { ...initialState, ...overrides };
}

describe('onboarding reducer: BACK', () => {
  it('is a no-op on the first question of a set (nothing earlier to revisit)', () => {
    const state = makeState({ step: 'quickMode', mode: 'quick', currentQuickIndex: 0 });

    expect(canGoBack(state)).toBe(false);
    expect(applyOnboardingAction(state, { type: 'BACK' })).toBe(state);
  });

  it('moves one question back inside the quick set and keeps the earlier answer for highlighting', () => {
    const state = makeState({
      step: 'quickMode',
      mode: 'quick',
      currentQuickIndex: 2,
      quickModeAnswers: { sector: 'Tech', experience: '2-5 años' },
    });

    const next = applyOnboardingAction(state, { type: 'BACK' });

    expect(canGoBack(state)).toBe(true);
    expect(next).toMatchObject({ step: 'quickMode', currentQuickIndex: 1 });
    expect(next.quickModeAnswers).toEqual({ sector: 'Tech', experience: '2-5 años' });
  });

  it('re-answering after BACK overwrites the answer and advances from that question', () => {
    const state = makeState({
      step: 'quickMode',
      mode: 'quick',
      currentQuickIndex: 1,
      quickModeAnswers: { sector: 'Tech', experience: '2-5 años' },
    });

    const next = applyOnboardingAction(state, { type: 'QUICK_ANSWER', questionId: 'experience', value: '10+ años' });

    expect(next.quickModeAnswers.experience).toBe('10+ años');
    expect(next.currentQuickIndex).toBe(2);
    expect(next.step).toBe('quickMode');
  });

  it('moves back inside the aspirations set', () => {
    const state = makeState({
      step: 'aspirations',
      mode: 'quick',
      currentAspirationIndex: 1,
      aspirationAnswers: { trackPreference: 'ic' },
    });

    expect(applyOnboardingAction(state, { type: 'BACK' })).toMatchObject({
      step: 'aspirations',
      currentAspirationIndex: 0,
      aspirationAnswers: { trackPreference: 'ic' },
    });
  });

  it('moves back inside the follow-up set and drops the response recorded for the revisited question', () => {
    const state = makeState({
      step: 'followUp',
      mode: 'interview',
      currentFollowUpIndex: 1,
      followUpQuestions: [
        { question: 'q1', placeholder: '' },
        { question: 'q2', placeholder: '' },
      ],
      allResponses: [
        { question: 'opening', response: 'a0', responseMethod: 'text' },
        { question: 'q1', response: 'a1', responseMethod: 'text' },
      ],
    });

    const next = applyOnboardingAction(state, { type: 'BACK' });

    expect(next.currentFollowUpIndex).toBe(0);
    // Re-submitting q1 appends again, so the old q1 answer must be gone.
    expect(next.allResponses).toEqual([{ question: 'opening', response: 'a0', responseMethod: 'text' }]);
  });

  it('is blocked from the first follow-up back into the opening (follow-ups were generated from it)', () => {
    const state = makeState({
      step: 'followUp',
      mode: 'interview',
      currentFollowUpIndex: 0,
      followUpQuestions: [{ question: 'q1', placeholder: '' }],
      allResponses: [{ question: 'opening', response: 'a0', responseMethod: 'text' }],
    });

    expect(canGoBack(state)).toBe(false);
    expect(applyOnboardingAction(state, { type: 'BACK' })).toBe(state);
  });

  it('goes from the first aspiration back to the last quick question: no profile exists yet', () => {
    const state = makeState({
      step: 'aspirations',
      mode: 'quick',
      currentAspirationIndex: 0,
      currentQuickIndex: QUICK_QUESTIONS.length - 1,
      quickModeAnswers: { sector: 'Tech' },
    });

    expect(canGoBack(state)).toBe(true);
    expect(applyOnboardingAction(state, { type: 'BACK' })).toMatchObject({
      step: 'quickMode',
      currentQuickIndex: QUICK_QUESTIONS.length - 1,
      quickModeAnswers: { sector: 'Tech' },
    });
  });

  it('stays on the first aspiration in interview mode so no follow-up answer is dropped', () => {
    const state = makeState({ step: 'aspirations', mode: 'interview', currentAspirationIndex: 0 });
    expect(canGoBack(state)).toBe(false);
    expect(applyOnboardingAction(state, { type: 'BACK' })).toBe(state);
  });

  it('never goes back from steps without a question index', () => {
    for (const step of [
      'modeSelection',
      'opening',
      'generatingFollowUps',
      'generatingProfile',
      'addFirstJob',
      'complete',
      'error',
    ] as const) {
      const state = makeState({ step, mode: 'interview', currentFollowUpIndex: 3, currentQuickIndex: 3 });
      expect(canGoBack(state)).toBe(false);
      expect(applyOnboardingAction(state, { type: 'BACK' })).toBe(state);
    }
  });
});

describe('onboarding reducer: RESET', () => {
  it('returns to the initial state from an error so the user can retry without a page reload', () => {
    const state = makeState({
      step: 'error',
      mode: 'interview',
      error: 'boom',
      allResponses: [{ question: 'opening', response: 'a0', responseMethod: 'text' }],
      followUpQuestions: [{ question: 'q1', placeholder: '' }],
      currentFollowUpIndex: 1,
    });

    expect(applyOnboardingAction(state, { type: 'RESET' })).toEqual(initialState);
  });
});

describe('getProfileSummaryItems', () => {
  it('maps enumerated answers to field and option label keys', () => {
    const items = getProfileSummaryItems(
      { sector: 'Tech', level: 'Senior', role: 'Backend' },
      { trackPreference: 'ic', targetRole: 'same', targetSeniority: 'staff' },
    );

    expect(items).toEqual([
      { id: 'sector', fieldKey: 'profile.fields.sector', labelKey: 'quickMode.sector.options.tech' },
      { id: 'level', fieldKey: 'profile.fields.seniorityLevel', labelKey: 'quickMode.level.options.senior' },
      { id: 'role', fieldKey: 'profile.fields.targetRole', labelKey: 'quickMode.role.options.backend' },
      { id: 'trackPreference', fieldKey: 'profile.fields.trackPreference', labelKey: 'aspirations.track.options.ic' },
      {
        id: 'targetRole',
        fieldKey: 'profile.fields.aspirationTargetRole',
        labelKey: 'aspirations.targetRole.sameRole',
      },
      {
        id: 'targetSeniority',
        fieldKey: 'profile.fields.targetSeniority',
        labelKey: 'aspirations.targetSeniority.options.staff',
      },
    ]);
  });

  it('resolves a concrete target role through the role option list', () => {
    const items = getProfileSummaryItems({}, { targetRole: 'Data Scientist' });
    expect(items).toEqual([
      { id: 'targetRole', fieldKey: 'profile.fields.aspirationTargetRole', labelKey: 'quickMode.role.options.ds' },
    ]);
  });

  it('never surfaces values that are not enumerated options (no free text on screen)', () => {
    const items = getProfileSummaryItems(
      { sector: 'my private employer name', level: 'Senior' },
      { targetRole: 'a typed role', unknownQuestion: 'x' },
    );

    expect(items.map((i) => i.id)).toEqual(['level']);
    expect(JSON.stringify(items)).not.toContain('private');
    expect(JSON.stringify(items)).not.toContain('typed role');
  });

  it('covers every quick and aspiration question id', () => {
    const quick = Object.fromEntries(QUICK_QUESTIONS.map((q) => [q.id, q.options[0]?.value ?? 'same']));
    const aspirations = Object.fromEntries(
      ASPIRATION_QUESTIONS.map((q) => [q.id, q.includeRoles ? 'same' : q.options[0].value]),
    );

    const ids = getProfileSummaryItems(quick, aspirations).map((i) => i.id);

    expect(ids).toEqual([...QUICK_QUESTIONS.map((q) => q.id), ...ASPIRATION_QUESTIONS.map((q) => q.id)]);
  });
});

describe('onboarding draft round-trip', () => {
  it('persists only enumerated progress and restores it into the same step', () => {
    const state = makeState({
      mode: 'quick',
      step: 'quickMode',
      quickModeAnswers: { sector: 'Tech', experience: '2-5 años' },
      currentQuickIndex: 2,
    });
    const draft = toOnboardingDraft(state);
    expect(draft).toEqual({
      mode: 'quick',
      step: 'quickMode',
      quickModeAnswers: { sector: 'Tech', experience: '2-5 años' },
      aspirationAnswers: {},
      currentQuickIndex: 2,
      currentAspirationIndex: 0,
    });

    const restored = applyOnboardingAction(initialState, { type: 'RESTORE_DRAFT', draft: draft! });
    expect(restored).toEqual(state);
  });

  it('has nothing to persist for mode selection, loading, interview free text or terminal steps', () => {
    expect(toOnboardingDraft(initialState)).toBeNull();
    expect(toOnboardingDraft(makeState({ mode: 'interview', step: 'opening' }))).toBeNull();
    expect(
      toOnboardingDraft(
        makeState({
          mode: 'interview',
          step: 'followUp',
          allResponses: [{ question: 'q', response: 'free text', responseMethod: 'text' }],
        }),
      ),
    ).toBeNull();
    expect(toOnboardingDraft(makeState({ mode: 'quick', step: 'generatingProfile' }))).toBeNull();
    expect(toOnboardingDraft(makeState({ mode: 'quick', step: 'complete' }))).toBeNull();
  });

  it('RESTORE_DRAFT applies the stored step as is and brings back no interview free text', () => {
    const restored = applyOnboardingAction(initialState, {
      type: 'RESTORE_DRAFT',
      draft: {
        mode: 'interview',
        step: 'aspirations',
        quickModeAnswers: {},
        aspirationAnswers: { trackPreference: 'ic' },
        currentQuickIndex: 0,
        currentAspirationIndex: 1,
      },
    });
    expect(restored.step).toBe('aspirations');
    expect(restored.allResponses).toEqual([]);
    expect(restored.followUpQuestions).toEqual([]);
    expect(canGoBack(restored)).toBe(true);
  });
});

describe('onboarding flow: the profile is generated once, at the end', () => {
  it('goes from the last quick question straight to the aspirations, with no AI wait in between', () => {
    const last = QUICK_QUESTIONS[QUICK_QUESTIONS.length - 1];
    const state = makeState({ step: 'quickMode', mode: 'quick', currentQuickIndex: QUICK_QUESTIONS.length - 1 });
    expect(applyOnboardingAction(state, { type: 'QUICK_ANSWER', questionId: last.id, value: 'x' })).toMatchObject({
      step: 'aspirations',
      currentAspirationIndex: 0,
    });
  });

  it('goes from the last follow-up to the aspirations too', () => {
    const state = makeState({
      step: 'followUp',
      mode: 'interview',
      followUpQuestions: [{ question: 'Q1', placeholder: '' }],
      currentFollowUpIndex: 0,
    });
    expect(
      applyOnboardingAction(state, { type: 'FOLLOWUP_SUBMITTED', response: 'answer', responseMethod: 'text' }),
    ).toMatchObject({ step: 'aspirations', allResponses: [{ question: 'Q1', response: 'answer' }] });
  });

  it('generates after the last aspiration, then asks for the first job', () => {
    const last = ASPIRATION_QUESTIONS[ASPIRATION_QUESTIONS.length - 1];
    const state = makeState({
      step: 'aspirations',
      mode: 'quick',
      currentAspirationIndex: ASPIRATION_QUESTIONS.length - 1,
    });
    const generating = applyOnboardingAction(state, {
      type: 'ASPIRATION_ANSWER',
      questionId: last.id,
      value: 'senior',
    });
    expect(generating.step).toBe('generatingProfile');
    expect(applyOnboardingAction(generating, { type: 'PROFILE_COMPLETE' }).step).toBe('addFirstJob');
  });

  it('retries a failed generation keeping every answer', () => {
    const failed = makeState({
      step: 'error',
      mode: 'quick',
      error: 'boom',
      quickModeAnswers: { sector: 'Tech' },
      aspirationAnswers: { targetSeniority: 'senior' },
    });
    expect(applyOnboardingAction(failed, { type: 'RETRY_PROFILE' })).toMatchObject({
      step: 'generatingProfile',
      error: null,
      quickModeAnswers: { sector: 'Tech' },
      aspirationAnswers: { targetSeniority: 'senior' },
    });
    // Nothing to retry before a mode was chosen.
    expect(applyOnboardingAction(makeState({ step: 'error' }), { type: 'RETRY_PROFILE' }).step).toBe('error');
  });

  it('counts every question against one fixed total', () => {
    const total = QUICK_QUESTIONS.length + ASPIRATION_QUESTIONS.length;
    expect(getProgressInfo(makeState({ step: 'quickMode', mode: 'quick', currentQuickIndex: 0 }))).toEqual({
      current: 1,
      total,
    });
    expect(getProgressInfo(makeState({ step: 'aspirations', mode: 'quick', currentAspirationIndex: 0 }))).toEqual({
      current: QUICK_QUESTIONS.length + 1,
      total,
    });
    // Interview: before the follow-ups exist, the total already assumes the expected number.
    const interviewTotal = 1 + EXPECTED_FOLLOW_UPS + ASPIRATION_QUESTIONS.length;
    expect(getProgressInfo(makeState({ step: 'opening', mode: 'interview' }))).toEqual({
      current: 1,
      total: interviewTotal,
    });
    expect(
      getProgressInfo(
        makeState({
          step: 'followUp',
          mode: 'interview',
          followUpQuestions: Array.from({ length: EXPECTED_FOLLOW_UPS }, () => ({ question: 'q', placeholder: '' })),
        }),
      ),
    ).toEqual({ current: 2, total: interviewTotal });
  });

  it('never drafts interview progress before the first-job step (its answers are free text)', () => {
    expect(toOnboardingDraft(makeState({ mode: 'interview', step: 'aspirations' }))).toBeNull();
    expect(toOnboardingDraft(makeState({ mode: 'interview', step: 'addFirstJob' }))?.step).toBe('addFirstJob');
    expect(toOnboardingDraft(makeState({ mode: 'quick', step: 'aspirations' }))?.step).toBe('aspirations');
  });
});
