// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { wordDiff } from '@/lib/resume/word-diff';

describe('wordDiff', () => {
  it('marks only the changed words', () => {
    const ops = wordDiff('Built ETL pipelines for finance', 'Designed ETL pipelines for the finance team');
    expect(ops.filter((o) => o.type === 'delete').map((o) => o.text)).toEqual(['Built']);
    expect(ops.filter((o) => o.type === 'insert').map((o) => o.text.trim())).toEqual(['Designed', 'the', 'team']);
    expect(ops.map((o) => (o.type === 'delete' ? '' : o.text)).join('')).toBe(
      'Designed ETL pipelines for the finance team',
    );
  });

  it('handles identical and empty inputs', () => {
    expect(wordDiff('same text', 'same text')).toEqual([{ type: 'equal', text: 'same text' }]);
    expect(wordDiff('', 'new')).toEqual([{ type: 'insert', text: 'new' }]);
    expect(wordDiff('old', '')).toEqual([{ type: 'delete', text: 'old' }]);
  });
});

describe('isDiffReadable', () => {
  it('keeps the diff for a sentence edit and drops it for a reorder or rewrite', async () => {
    const { isDiffReadable, diffChangeRatio } = await import('@/lib/resume/word-diff');
    const edit = wordDiff(
      'Lead Engineer y Backend Developer con experiencia en microservicios en Java y Kotlin.',
      'Lead Engineer y Backend Developer con experiencia en desarrollo de microservicios en Java y Kotlin.',
    );
    expect(isDiffReadable(edit)).toBe(true);

    // A reorder of the same words struck and re-inserted
    // almost everything and read as noise.
    const reorder = wordDiff(
      'Lead Engineer y Backend Developer con experiencia en microservicios en Java y Kotlin.',
      'Backend Developer y Lead Engineer especializado en microservicios con Java y Kotlin.',
    );
    expect(diffChangeRatio(reorder)).toBeGreaterThan(0.35);
    expect(isDiffReadable(reorder)).toBe(false);

    expect(isDiffReadable(wordDiff('', 'Texto nuevo para un campo vacío'))).toBe(false);
    expect(isDiffReadable(wordDiff('igual', 'igual'))).toBe(true);
  });
});
