/**
 * Pure, generic search/filter/sort helpers for the B2B roster tables. They
 * operate on rows already authorized and returned by Convex; nothing here
 * widens access, it only reorders or narrows what is on screen.
 */

type SortDirection = 'asc' | 'desc';

export type SortState<K extends string> = {
  key: K;
  direction: SortDirection;
};

export type SortValue = string | number | null | undefined;

export type SortAccessors<Row, K extends string> = Record<K, (row: Row) => SortValue>;

export type TableFilters = {
  /** Case-insensitive substring matched against the row email. */
  search: string;
  /** `'all'` disables the status filter; any other value must match exactly. */
  status: 'all' | string;
};

export type FilterAccessors<Row> = {
  getEmail: (row: Row) => string;
  getStatus: (row: Row) => string;
};

export const ALL_STATUSES = 'all';

export function normalizeSearch(search: string): string {
  return search.trim().toLocaleLowerCase();
}

export function filterRows<Row>(
  rows: readonly Row[],
  filters: TableFilters,
  { getEmail, getStatus }: FilterAccessors<Row>,
): Row[] {
  const search = normalizeSearch(filters.search);
  const status = filters.status;
  return rows.filter((row) => {
    if (search && !getEmail(row).toLocaleLowerCase().includes(search)) return false;
    if (status !== ALL_STATUSES && getStatus(row) !== status) return false;
    return true;
  });
}

function isMissing(value: SortValue): value is null | undefined {
  return value === null || value === undefined;
}

/**
 * Compares two sort values in ascending order. Strings use a base-sensitivity
 * locale comparison (case- and accent-insensitive); numbers compare
 * numerically. Missing values are reported as "greater" so callers can keep
 * them last regardless of direction.
 */
export function compareSortValues(a: SortValue, b: SortValue): number {
  if (isMissing(a) && isMissing(b)) return 0;
  if (isMissing(a)) return 1;
  if (isMissing(b)) return -1;
  if (typeof a === 'string' && typeof b === 'string') {
    return a.localeCompare(b, undefined, { sensitivity: 'base' });
  }
  if (typeof a === 'number' && typeof b === 'number') {
    return a === b ? 0 : a < b ? -1 : 1;
  }
  return String(a).localeCompare(String(b), undefined, { sensitivity: 'base' });
}

/**
 * Returns a sorted copy. The sort is stable (equal keys keep their incoming
 * order) and `null`/`undefined` values are always last, even when descending,
 * so "no date yet" rows never jump to the top.
 */
export function sortRows<Row, K extends string>(
  rows: readonly Row[],
  sort: SortState<K> | null,
  accessors: SortAccessors<Row, K>,
): Row[] {
  if (!sort) return [...rows];
  const accessor = accessors[sort.key];
  const sign = sort.direction === 'asc' ? 1 : -1;
  return rows
    .map((row, index) => ({ row, index, value: accessor(row) }))
    .sort((left, right) => {
      const leftMissing = isMissing(left.value);
      const rightMissing = isMissing(right.value);
      if (leftMissing !== rightMissing) return leftMissing ? 1 : -1;
      const comparison = leftMissing ? 0 : compareSortValues(left.value, right.value) * sign;
      return comparison !== 0 ? comparison : left.index - right.index;
    })
    .map((entry) => entry.row);
}

/**
 * Cycles the sort for a column: clicking the active column flips direction,
 * clicking a different column starts ascending.
 */
export function toggleSort<K extends string>(current: SortState<K> | null, key: K): SortState<K> {
  if (current && current.key === key) {
    return { key, direction: current.direction === 'asc' ? 'desc' : 'asc' };
  }
  return { key, direction: 'asc' };
}

/**
 * Ranks a cohort progress attention status so that students who need
 * follow-up sort first, then students on track, then everything else
 * (`unknown`, truncated, future statuses). Lower rank sorts first.
 */
export function rankAttentionStatus(status: string): number {
  switch (status) {
    case 'needs_attention':
      return 0;
    case 'on_track':
      return 1;
    default:
      return 2;
  }
}
