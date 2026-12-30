/** Rolling windows (days) the admin stats panels offer. */
export const STATS_WINDOWS = [7, 30, 90] as const;

/**
 * `value` as a whole percentage of `of`. With no base it is empty when there
 * is nothing to count either (a row of zeros stays quiet) and an em dash when
 * there are items but nothing to compare them with.
 */
export function share(value: number, of: number): string {
  if (of > 0) return `${Math.round((value / of) * 100)}%`;
  return value > 0 ? '—' : '';
}
