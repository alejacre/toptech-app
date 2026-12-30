// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { getLinkedInSystemPrompt } from '@/lib/ai/prompts/linkedin-prompts';
import { getJobFitSystemPrompt } from '@/lib/ai/prompts/job-fit-prompts';
import {
  getOnboardingFollowUpSystemPrompt,
  getOnboardingProfileSystemPrompt,
} from '@/lib/ai/prompts/onboarding-prompts';
import { allLinkedInPrompts, allOnboardingPrompts, sha256 } from './legacy-pin-cases';

/**
 * A locale that lost the single-language A/B keeps its old prompt, and "old"
 * means byte-identical: these hashes are the full prompt text of every mode the
 * fallback can produce, computed from the prompt modules of
 * `refactor/top-tier-audit` before the rewrite (ADR 0017). If one changes, the
 * fallback is no longer the prompt that won the A/B.
 */
describe('legacy prompt fallbacks stay byte-identical', () => {
  it('LinkedIn fr, all four input modes', () => {
    expect(sha256(allLinkedInPrompts('fr', getLinkedInSystemPrompt))).toBe(
      '428d8f97a16366361a5ca106a1eb3f06598fb8b6209cc961749c24fc3794215a',
    );
  });

  it('Job Fit fr', () => {
    expect(sha256(getJobFitSystemPrompt('fr'))).toBe(
      'ac92b2847bc8aade85b225d116e1a71330e2111f076376b78dbeb3175438c90a',
    );
  });

  it('onboarding fr (follow-up, interview and quick profile)', () => {
    expect(
      sha256(allOnboardingPrompts('fr', getOnboardingFollowUpSystemPrompt, getOnboardingProfileSystemPrompt)),
    ).toBe('414f06898def5625612b8460719e3a79a9bd3268017c1c0d2ee630362a7858a2');
  });
});
