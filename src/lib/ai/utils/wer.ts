/**
 * Word Error Rate (WER) for ASR evaluation (#3).
 *
 * WER = (substitutions + insertions + deletions) / reference_word_count,
 * computed with word-level Levenshtein edit distance. Used by the ASR eval
 * harness to score hosted-Whisper transcripts against ground-truth references.
 * Pure TypeScript — no Python/jiwer dependency for a single-maintainer project.
 */

import { tokenizeWords } from './text';

export interface WerResult {
  /** Word Error Rate: edits / reference words. 0 = perfect; can exceed 1. */
  wer: number;
  substitutions: number;
  insertions: number;
  deletions: number;
  /** Word count of the (normalized) reference. */
  referenceWords: number;
  /** Word count of the (normalized) hypothesis. */
  hypothesisWords: number;
}

/**
 * Normalize a transcript for fair comparison: lowercase, strip punctuation,
 * keep letters/numbers across scripts. Shared with the fluency util via
 * tokenizeWords so both normalize identically.
 */
export const normalizeForWer = tokenizeWords;

/**
 * Compute WER between a reference and a hypothesis transcript.
 *
 * @param reference - Ground-truth transcript.
 * @param hypothesis - ASR-produced transcript to score.
 * @returns Edit counts and the normalized WER.
 */
export function computeWER(reference: string, hypothesis: string): WerResult {
  const ref = normalizeForWer(reference);
  const hyp = normalizeForWer(hypothesis);
  const r = ref.length;
  const h = hyp.length;

  // Degenerate cases: empty reference. WER is conventionally 0 when both are
  // empty, and 1-per-inserted-word (reported as the insertion count) otherwise.
  if (r === 0) {
    return {
      wer: h === 0 ? 0 : 1,
      substitutions: 0,
      insertions: h,
      deletions: 0,
      referenceWords: 0,
      hypothesisWords: h,
    };
  }

  // Levenshtein DP over words, tracking the edit type along the optimal path.
  // d[i][j] = min edits to turn ref[0..i) into hyp[0..j).
  const d: number[][] = Array.from({ length: r + 1 }, () => new Array<number>(h + 1).fill(0));
  for (let i = 0; i <= r; i++) d[i][0] = i;
  for (let j = 0; j <= h; j++) d[0][j] = j;

  for (let i = 1; i <= r; i++) {
    for (let j = 1; j <= h; j++) {
      if (ref[i - 1] === hyp[j - 1]) {
        d[i][j] = d[i - 1][j - 1];
      } else {
        const sub = d[i - 1][j - 1] + 1;
        const ins = d[i][j - 1] + 1;
        const del = d[i - 1][j] + 1;
        d[i][j] = Math.min(sub, ins, del);
      }
    }
  }

  // Backtrack to attribute edits to substitutions / insertions / deletions.
  // The total (sub+ins+del) always equals the Levenshtein distance d[r][h], so
  // `wer` is exact regardless of how ties are resolved; only the per-type split
  // varies between equally-optimal alignments. Each branch checks the EXACT
  // cost relationship to its neighbor before stepping, and the final branch is
  // guarded (not a bare else) so a corrupted DP table fails loudly rather than
  // silently miscounting a deletion.
  let i = r;
  let j = h;
  let substitutions = 0;
  let insertions = 0;
  let deletions = 0;

  while (i > 0 || j > 0) {
    if (i > 0 && j > 0 && ref[i - 1] === hyp[j - 1] && d[i][j] === d[i - 1][j - 1]) {
      // Match: free diagonal step.
      i--;
      j--;
    } else if (i > 0 && j > 0 && d[i][j] === d[i - 1][j - 1] + 1) {
      substitutions++;
      i--;
      j--;
    } else if (j > 0 && d[i][j] === d[i][j - 1] + 1) {
      insertions++;
      j--;
    } else if (i > 0 && d[i][j] === d[i - 1][j] + 1) {
      deletions++;
      i--;
    } else {
      // Unreachable for a correctly-constructed DP table; fail loud if not.
      throw new Error('WER backtrack: inconsistent edit-distance table');
    }
  }

  const edits = substitutions + insertions + deletions;
  return {
    wer: edits / r,
    substitutions,
    insertions,
    deletions,
    referenceWords: r,
    hypothesisWords: h,
  };
}
