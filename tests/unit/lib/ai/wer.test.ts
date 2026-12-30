// @vitest-environment node
import { describe, it, expect } from 'vitest';
import { computeWER, normalizeForWer } from '@/lib/ai/utils/wer';

describe('normalizeForWer', () => {
  it('lowercases, strips punctuation, and splits on whitespace', () => {
    expect(normalizeForWer('Hello, World!')).toEqual(['hello', 'world']);
  });

  it('collapses repeated whitespace and trims', () => {
    expect(normalizeForWer('  foo   bar  ')).toEqual(['foo', 'bar']);
  });

  it('preserves accented letters and numbers', () => {
    expect(normalizeForWer('Café 123 número')).toEqual(['café', '123', 'número']);
  });

  it('returns empty array for empty/punctuation-only input', () => {
    expect(normalizeForWer('')).toEqual([]);
    expect(normalizeForWer('...!!')).toEqual([]);
  });
});

describe('computeWER', () => {
  it('returns 0 for identical transcripts', () => {
    const r = computeWER('the quick brown fox', 'the quick brown fox');
    expect(r.wer).toBe(0);
    expect(r.substitutions).toBe(0);
    expect(r.insertions).toBe(0);
    expect(r.deletions).toBe(0);
  });

  it('counts a single substitution', () => {
    const r = computeWER('the quick brown fox', 'the quick red fox');
    expect(r.substitutions).toBe(1);
    expect(r.insertions).toBe(0);
    expect(r.deletions).toBe(0);
    expect(r.wer).toBeCloseTo(1 / 4, 5);
  });

  it('counts a single insertion', () => {
    const r = computeWER('the quick fox', 'the quick brown fox');
    expect(r.insertions).toBe(1);
    expect(r.substitutions).toBe(0);
    expect(r.deletions).toBe(0);
    expect(r.wer).toBeCloseTo(1 / 3, 5);
  });

  it('counts a single deletion', () => {
    const r = computeWER('the quick brown fox', 'the quick fox');
    expect(r.deletions).toBe(1);
    expect(r.substitutions).toBe(0);
    expect(r.insertions).toBe(0);
    expect(r.wer).toBeCloseTo(1 / 4, 5);
  });

  it('is invariant to case and punctuation (normalization)', () => {
    const r = computeWER('The quick, brown fox.', 'the QUICK brown fox');
    expect(r.wer).toBe(0);
  });

  it('handles combined edits', () => {
    // ref: a b c d  | hyp: a x c d e  → 1 sub (b→x) + 1 ins (e)
    const r = computeWER('a b c d', 'a x c d e');
    expect(r.substitutions).toBe(1);
    expect(r.insertions).toBe(1);
    expect(r.deletions).toBe(0);
    expect(r.wer).toBeCloseTo(2 / 4, 5);
  });

  it('treats total mismatch as WER 1.0 for equal-length transcripts', () => {
    const r = computeWER('one two three', 'four five six');
    expect(r.substitutions).toBe(3);
    expect(r.wer).toBe(1);
  });

  it('reports insertions when reference is empty', () => {
    const r = computeWER('', 'unexpected words here');
    expect(r.wer).toBe(1);
    expect(r.insertions).toBe(3);
    expect(r.referenceWords).toBe(0);
  });

  it('returns 0 when both are empty', () => {
    expect(computeWER('', '').wer).toBe(0);
  });

  it('can exceed 1.0 when hypothesis is much longer', () => {
    // ref: a b  | hyp: a b c d e  → 3 insertions / 2 ref words = 1.5
    const r = computeWER('a b', 'a b c d e');
    expect(r.insertions).toBe(3);
    expect(r.wer).toBeCloseTo(3 / 2, 5);
  });

  it('keeps edit total equal to the Levenshtein distance under ties', () => {
    // ref: a | hyp: b c — equally valid as (sub a→b + ins c) or (ins b + sub a→c)
    // etc. Whatever the attribution, the total must equal the distance (2) and
    // WER must be exact (2 / 1 ref word = 2).
    const r = computeWER('a', 'b c');
    expect(r.substitutions + r.insertions + r.deletions).toBe(2);
    expect(r.wer).toBeCloseTo(2 / 1, 5);
  });

  it('attributes a pure deletion correctly (final backtrack branch)', () => {
    // ref: a b c | hyp: a c → exactly one deletion (b), no subs/ins
    const r = computeWER('a b c', 'a c');
    expect(r.deletions).toBe(1);
    expect(r.substitutions).toBe(0);
    expect(r.insertions).toBe(0);
  });
});
