// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { buildOnboardingFollowUpJobParams, buildOnboardingProfileJobParams } from '@/lib/ai/client';
import { getOnboardingOpeningQuestion } from '@/lib/ai/prompts/onboarding-prompts';
import { onboardingFollowUpSchema, onboardingProfileSchema } from '@/lib/validations/onboarding';

const locales = ['es', 'en', 'fr', 'it'] as const;
const responses = [
  { question: 'sector', response: 'Finanzas', responseMethod: 'text' },
  { question: 'role', response: 'Data Analyst', responseMethod: 'text' },
];

describe('onboarding prompts', () => {
  // The builders never passed a locale, so every user got the Spanish prompt.
  it('gives every locale its own profile and follow-up prompts', () => {
    const profile = new Set(
      locales.map((locale) => buildOnboardingProfileJobParams({ responses, mode: 'quick', locale }).systemPrompt),
    );
    const followUp = new Set(
      locales.map(
        (locale) => buildOnboardingFollowUpJobParams({ initialResponse: 'x'.repeat(40), locale }).systemPrompt,
      ),
    );
    expect(profile.size).toBe(4);
    expect(followUp.size).toBe(4);
  });

  it('keeps Spanish as the default for callers without a locale', () => {
    expect(buildOnboardingProfileJobParams({ responses }).systemPrompt).toBe(
      buildOnboardingProfileJobParams({ responses, locale: 'es' }).systemPrompt,
    );
  });

  it('forbids guessed skills and quick-mode inference in every locale', () => {
    for (const locale of locales) {
      const quick = buildOnboardingProfileJobParams({ responses, mode: 'quick', locale }).systemPrompt;
      expect(quick, locale).toMatch(/keySkills/);
      expect(quick, locale).not.toMatch(/infiriendo|inferring|en déduisant|deducendo/);
    }
    const en = buildOnboardingProfileJobParams({ responses, mode: 'quick', locale: 'en' }).systemPrompt;
    expect(en).toContain('ONLY skills the user explicitly named');
  });

  it('asks the opening question in the UI language', () => {
    expect(getOnboardingOpeningQuestion('en')).toMatch(/^Tell me about yourself/);
    expect(getOnboardingOpeningQuestion('it')).toMatch(/^Parlami di te/);
    expect(getOnboardingOpeningQuestion('xx')).toBe(getOnboardingOpeningQuestion('es'));
  });

  it('accepts the locale on both routes and rejects unknown ones', () => {
    expect(onboardingFollowUpSchema.safeParse({ initialResponse: 'x'.repeat(40), locale: 'it' }).success).toBe(true);
    expect(onboardingProfileSchema.safeParse({ responses, locale: 'fr' }).success).toBe(true);
    expect(onboardingProfileSchema.safeParse({ responses, locale: 'de' }).success).toBe(false);
  });
});
