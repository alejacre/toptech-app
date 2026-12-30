// @vitest-environment node
import { describe, expect, it } from 'vitest';
import {
  ASPIRATION_QUESTION_IDS,
  MAX_DRAFT_VALUE_LENGTH,
  QUICK_QUESTION_IDS,
  sanitizeOnboardingDraft,
} from '@/lib/onboarding/draft';
import {
  ASPIRATION_QUESTIONS,
  QUICK_QUESTIONS,
} from '@/app/[locale]/(app)/onboarding/_components/onboarding-questions';

const validDraft = {
  mode: 'quick',
  step: 'quickMode',
  quickModeAnswers: { sector: 'Tech', experience: '2-5 años' },
  aspirationAnswers: {},
  currentQuickIndex: 2,
  currentAspirationIndex: 0,
};

describe('onboarding draft schema', () => {
  it('stays in sync with the questionnaire ids so Convex accepts every real answer', () => {
    expect(QUICK_QUESTIONS.map((q) => q.id)).toEqual([...QUICK_QUESTION_IDS]);
    expect(ASPIRATION_QUESTIONS.map((q) => q.id)).toEqual([...ASPIRATION_QUESTION_IDS]);
  });

  it('every enumerated option fits the value limit', () => {
    const values = [...QUICK_QUESTIONS, ...ASPIRATION_QUESTIONS].flatMap((q) => q.options.map((o) => o.value));
    expect(values.length).toBeGreaterThan(0);
    for (const value of values) expect(value.length).toBeLessThanOrEqual(MAX_DRAFT_VALUE_LENGTH);
  });

  it('accepts a well-formed draft and strips nothing from it', () => {
    expect(sanitizeOnboardingDraft(validDraft)).toEqual(validDraft);
  });

  it('rejects unknown question ids instead of storing them', () => {
    expect(sanitizeOnboardingDraft({ ...validDraft, quickModeAnswers: { notes: 'Tech' } })).toBeNull();
    expect(sanitizeOnboardingDraft({ ...validDraft, aspirationAnswers: { sector: 'Tech' } })).toBeNull();
  });

  it('rejects free text: oversized, empty or non-string values', () => {
    const long = 'x'.repeat(MAX_DRAFT_VALUE_LENGTH + 1);
    expect(sanitizeOnboardingDraft({ ...validDraft, quickModeAnswers: { sector: long } })).toBeNull();
    expect(sanitizeOnboardingDraft({ ...validDraft, quickModeAnswers: { sector: '' } })).toBeNull();
    expect(sanitizeOnboardingDraft({ ...validDraft, quickModeAnswers: { sector: 3 } })).toBeNull();
  });

  it('rejects unknown modes, steps and out-of-range indices', () => {
    expect(sanitizeOnboardingDraft({ ...validDraft, mode: 'voice' })).toBeNull();
    expect(sanitizeOnboardingDraft({ ...validDraft, step: 'opening' })).toBeNull();
    expect(sanitizeOnboardingDraft({ ...validDraft, currentQuickIndex: QUICK_QUESTION_IDS.length })).toBeNull();
    expect(sanitizeOnboardingDraft({ ...validDraft, currentAspirationIndex: -1 })).toBeNull();
    expect(sanitizeOnboardingDraft({ ...validDraft, currentQuickIndex: 1.5 })).toBeNull();
    expect(sanitizeOnboardingDraft(null)).toBeNull();
  });
});
