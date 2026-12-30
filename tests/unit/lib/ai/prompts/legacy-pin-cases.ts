import { createHash } from 'node:crypto';

/**
 * Every prompt a legacy (hand-translated) fallback can produce, as one string
 * per feature and locale, so `prompt-legacy-pins.test.ts` can pin it by hash.
 * The pinned hashes were computed by running these same enumerations against
 * the prompt modules of `refactor/top-tier-audit`, before the single-language
 * rewrite (ADR 0017): a legacy fallback must stay byte-identical to that.
 */

export const sha256 = (text: string) => createHash('sha256').update(text).digest('hex');

type LinkedInSystem = (
  options: { includeVisualAnalysis: boolean; screenshotOnly: boolean; hasTextVisualSignals?: boolean },
  locale: 'fr' | 'it' | 'es' | 'en',
) => string;

export function allLinkedInPrompts(locale: 'fr' | 'it' | 'es' | 'en', system: LinkedInSystem): string {
  return [
    { includeVisualAnalysis: false, screenshotOnly: false },
    { includeVisualAnalysis: true, screenshotOnly: false },
    { includeVisualAnalysis: true, screenshotOnly: true },
    { includeVisualAnalysis: false, screenshotOnly: false, hasTextVisualSignals: true },
  ]
    .map((options) => system(options, locale))
    .join('\n<<<>>>\n');
}

export function allOnboardingPrompts(
  locale: 'fr' | 'it' | 'es' | 'en',
  followUp: (locale: 'fr' | 'it' | 'es' | 'en') => string,
  profile: (mode: 'interview' | 'quick', locale: 'fr' | 'it' | 'es' | 'en') => string,
): string {
  return [followUp(locale), profile('interview', locale), profile('quick', locale)].join('\n<<<>>>\n');
}
