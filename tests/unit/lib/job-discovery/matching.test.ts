// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { REVIEWABLE_DESCRIPTION_WORDS, offerChecks } from '@/lib/job-discovery/matching';

const words = (count: number) => Array.from({ length: count }, (_, index) => `word${index}`).join(' ');

describe('offerChecks', () => {
  it('passes a detailed offer with an https reference, without any score', () => {
    expect(offerChecks(words(REVIEWABLE_DESCRIPTION_WORDS), ' https://example.com/jobs/1 ')).toEqual([
      {
        code: 'descriptionDetail',
        state: 'present',
        wordCount: REVIEWABLE_DESCRIPTION_WORDS,
        minimumWordCount: REVIEWABLE_DESCRIPTION_WORDS,
      },
      { code: 'referenceUrl', state: 'present' },
    ]);
  });

  it('reports missing evidence: a short description, no link or a plain-http one', () => {
    expect(offerChecks('Short description')).toEqual([
      { code: 'descriptionDetail', state: 'missing', wordCount: 2, minimumWordCount: REVIEWABLE_DESCRIPTION_WORDS },
      { code: 'referenceUrl', state: 'missing' },
    ]);
    expect(offerChecks(words(50), 'http://example.com')[1]).toEqual({ code: 'referenceUrl', state: 'missing' });
  });
});
