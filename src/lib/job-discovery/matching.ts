export const REVIEWABLE_DESCRIPTION_WORDS = 40;

export type OfferQualityCheck =
  | {
      code: 'descriptionDetail';
      state: 'present' | 'missing';
      wordCount: number;
      minimumWordCount: number;
    }
  | {
      code: 'referenceUrl';
      state: 'present' | 'missing';
    };

function countWords(value: string): number {
  return value.match(/[\p{L}\p{N}]+/gu)?.length ?? 0;
}

/**
 * An explainable offer-quality checklist, with no fit estimate: no structured
 * profile reaches this point, so anything more precise would invent evidence.
 * A reference counts only as an https URL.
 */
export function offerChecks(description: string, url = ''): OfferQualityCheck[] {
  const wordCount = countWords(description);
  return [
    {
      code: 'descriptionDetail',
      state: wordCount >= REVIEWABLE_DESCRIPTION_WORDS ? 'present' : 'missing',
      wordCount,
      minimumWordCount: REVIEWABLE_DESCRIPTION_WORDS,
    },
    { code: 'referenceUrl', state: url.trim().startsWith('https://') ? 'present' : 'missing' },
  ];
}
