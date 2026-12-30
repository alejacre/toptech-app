// @vitest-environment node
import { describe, expect, it } from 'vitest';
import {
  compareSortValues,
  filterRows,
  rankAttentionStatus,
  sortRows,
  toggleSort,
  type SortAccessors,
  type SortState,
} from '@/lib/b2b/table-controls';

type Row = { id: string; email: string; status: string; invitedAt: number | undefined };

const rows: Row[] = [
  { id: 'a', email: 'Ana@Example.com', status: 'active', invitedAt: 30 },
  { id: 'b', email: 'bruno@example.com', status: 'invited', invitedAt: undefined },
  { id: 'c', email: 'carla@other.org', status: 'expired', invitedAt: 10 },
  { id: 'd', email: 'diego@example.com', status: 'active', invitedAt: 20 },
  { id: 'e', email: 'ana@example.com', status: 'revoked', invitedAt: 30 },
];

const filterAccessors = { getEmail: (row: Row) => row.email, getStatus: (row: Row) => row.status };
type Key = 'email' | 'status' | 'invitedAt';
const sortAccessors: SortAccessors<Row, Key> = {
  email: (row) => row.email,
  status: (row) => row.status,
  invitedAt: (row) => row.invitedAt,
};
const ids = (list: Row[]) => list.map((row) => row.id);

describe('filterRows', () => {
  it('matches email as a trimmed, case-insensitive substring so pasted emails still hit', () => {
    expect(ids(filterRows(rows, { search: '  ANA@ ', status: 'all' }, filterAccessors))).toEqual(['a', 'e']);
    expect(ids(filterRows(rows, { search: 'other.org', status: 'all' }, filterAccessors))).toEqual(['c']);
  });

  it('treats "all" as no status restriction and any other value as an exact match', () => {
    expect(ids(filterRows(rows, { search: '', status: 'all' }, filterAccessors))).toEqual(ids(rows));
    expect(ids(filterRows(rows, { search: '', status: 'active' }, filterAccessors))).toEqual(['a', 'd']);
    expect(ids(filterRows(rows, { search: '', status: 'expired' }, filterAccessors))).toEqual(['c']);
  });

  it('combines search and status with AND semantics', () => {
    expect(ids(filterRows(rows, { search: 'example.com', status: 'active' }, filterAccessors))).toEqual(['a', 'd']);
    expect(filterRows(rows, { search: 'nobody', status: 'active' }, filterAccessors)).toEqual([]);
  });

  it('returns a new array and leaves the input untouched', () => {
    const before = [...rows];
    const result = filterRows(rows, { search: '', status: 'all' }, filterAccessors);
    expect(result).not.toBe(rows);
    expect(rows).toEqual(before);
  });
});

describe('sortRows', () => {
  it('sorts strings case- and accent-insensitively, ascending and descending', () => {
    expect(ids(sortRows(rows, { key: 'email', direction: 'asc' }, sortAccessors))).toEqual(['a', 'e', 'b', 'c', 'd']);
    expect(ids(sortRows(rows, { key: 'email', direction: 'desc' }, sortAccessors))).toEqual(['d', 'c', 'b', 'a', 'e']);
  });

  it('sorts numbers numerically and keeps missing values last in both directions', () => {
    expect(ids(sortRows(rows, { key: 'invitedAt', direction: 'asc' }, sortAccessors))).toEqual([
      'c',
      'd',
      'a',
      'e',
      'b',
    ]);
    expect(ids(sortRows(rows, { key: 'invitedAt', direction: 'desc' }, sortAccessors))).toEqual([
      'a',
      'e',
      'd',
      'c',
      'b',
    ]);
  });

  it('is stable: rows with equal keys keep their incoming order', () => {
    const asc = sortRows(rows, { key: 'invitedAt', direction: 'asc' }, sortAccessors);
    const desc = sortRows(rows, { key: 'invitedAt', direction: 'desc' }, sortAccessors);
    expect(ids(asc).indexOf('a')).toBeLessThan(ids(asc).indexOf('e'));
    expect(ids(desc).indexOf('a')).toBeLessThan(ids(desc).indexOf('e'));
    expect(ids(sortRows(rows, { key: 'status', direction: 'asc' }, sortAccessors))).toEqual(['a', 'd', 'c', 'b', 'e']);
  });

  it('treats null like undefined and returns a copy when no sort is active', () => {
    const withNull = [{ ...rows[0], invitedAt: null as unknown as undefined }, rows[3]];
    expect(ids(sortRows(withNull, { key: 'invitedAt', direction: 'desc' }, sortAccessors))).toEqual(['d', 'a']);
    const untouched = sortRows(rows, null, sortAccessors);
    expect(untouched).not.toBe(rows);
    expect(ids(untouched)).toEqual(ids(rows));
  });

  it('does not mutate the input array', () => {
    const before = ids(rows);
    sortRows(rows, { key: 'email', direction: 'desc' }, sortAccessors);
    expect(ids(rows)).toEqual(before);
  });
});

describe('compareSortValues', () => {
  it('ranks missing values after every present value', () => {
    expect(compareSortValues(undefined, 'a')).toBeGreaterThan(0);
    expect(compareSortValues(null, 0)).toBeGreaterThan(0);
    expect(compareSortValues(1, undefined)).toBeLessThan(0);
    expect(compareSortValues(null, undefined)).toBe(0);
  });

  it('ignores case for strings and compares numbers numerically (not lexically)', () => {
    expect(compareSortValues('Ana', 'ana')).toBe(0);
    expect(compareSortValues(9, 10)).toBeLessThan(0);
  });
});

describe('toggleSort', () => {
  it('flips direction on the active column and starts ascending on a new one', () => {
    const start: SortState<Key> = { key: 'invitedAt', direction: 'desc' };
    expect(toggleSort(start, 'invitedAt')).toEqual({ key: 'invitedAt', direction: 'asc' });
    expect(toggleSort({ key: 'invitedAt', direction: 'asc' }, 'invitedAt')).toEqual({
      key: 'invitedAt',
      direction: 'desc',
    });
    expect(toggleSort(start, 'email')).toEqual({ key: 'email', direction: 'asc' });
    expect(toggleSort(null, 'email')).toEqual({ key: 'email', direction: 'asc' });
  });
});

describe('rankAttentionStatus', () => {
  it('puts students needing follow-up first, on-track second, and unknown or new statuses last', () => {
    expect(rankAttentionStatus('needs_attention')).toBeLessThan(rankAttentionStatus('on_track'));
    expect(rankAttentionStatus('on_track')).toBeLessThan(rankAttentionStatus('unknown'));
    expect(rankAttentionStatus('unknown')).toBe(rankAttentionStatus('something_new'));
  });

  it('drives sortRows so a coordinator sees the attention list in triage order', () => {
    const students = [
      { id: 'ok', status: 'on_track' },
      { id: 'unknown', status: 'unknown' },
      { id: 'late', status: 'needs_attention' },
      { id: 'ok-2', status: 'on_track' },
    ];
    const sorted = sortRows(
      students,
      { key: 'attention', direction: 'asc' },
      {
        attention: (row) => rankAttentionStatus(row.status),
      },
    );
    expect(sorted.map((row) => row.id)).toEqual(['late', 'ok', 'ok-2', 'unknown']);
  });
});
