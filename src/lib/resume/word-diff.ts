export type DiffOp = { type: 'equal' | 'insert' | 'delete'; text: string };

/**
 * Word-level diff (LCS) for showing what a proposal changes. Small inputs only:
 * a resume field is at most a few hundred words, so O(n·m) is fine.
 */
export function wordDiff(before: string, after: string): DiffOp[] {
  const a = before.split(/(\s+)/).filter((t) => t.length > 0);
  const b = after.split(/(\s+)/).filter((t) => t.length > 0);
  const n = a.length;
  const m = b.length;
  const lcs: number[][] = Array.from({ length: n + 1 }, () => new Array<number>(m + 1).fill(0));
  for (let i = n - 1; i >= 0; i--) {
    for (let j = m - 1; j >= 0; j--) {
      lcs[i][j] = a[i] === b[j] ? lcs[i + 1][j + 1] + 1 : Math.max(lcs[i + 1][j], lcs[i][j + 1]);
    }
  }
  const ops: DiffOp[] = [];
  const push = (type: DiffOp['type'], text: string) => {
    const last = ops[ops.length - 1];
    if (last && last.type === type) last.text += text;
    else ops.push({ type, text });
  };
  let i = 0;
  let j = 0;
  while (i < n && j < m) {
    if (a[i] === b[j]) {
      push('equal', a[i]);
      i++;
      j++;
    } else if (lcs[i + 1][j] >= lcs[i][j + 1]) {
      push('delete', a[i++]);
    } else {
      push('insert', b[j++]);
    }
  }
  while (i < n) push('delete', a[i++]);
  while (j < m) push('insert', b[j++]);
  return ops;
}

/** Share of the longer text's words that the diff touches (inserts or deletes). */
export function diffChangeRatio(ops: DiffOp[]): number {
  const words = (text: string) => text.split(/\s+/).filter(Boolean).length;
  let changed = 0;
  let before = 0;
  let after = 0;
  for (const op of ops) {
    const n = words(op.text);
    if (op.type === 'equal') {
      before += n;
      after += n;
    } else if (op.type === 'delete') {
      before += n;
      changed += n;
    } else {
      after += n;
      changed += n;
    }
  }
  const longest = Math.max(before, after);
  return longest === 0 ? 0 : changed / longest;
}

/**
 * A word diff helps when a proposal edits a sentence; it hurts when the
 * proposal reorders or rewrites it, because then nearly every word is struck
 * and re-inserted and the result reads as noise. Above this share of changed
 * words the panel shows the proposal as plain text instead.
 */
const DIFF_READABILITY_THRESHOLD = 0.35;

export function isDiffReadable(ops: DiffOp[]): boolean {
  return diffChangeRatio(ops) <= DIFF_READABILITY_THRESHOLD;
}
