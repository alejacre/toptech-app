'use client';

import { useCallback, useMemo, useState } from 'react';
import { useQueryParam } from '@/hooks/use-query-param';
import {
  ALL_STATUSES,
  filterRows,
  normalizeSearch,
  sortRows,
  toggleSort,
  type FilterAccessors,
  type SortAccessors,
  type SortState,
} from '@/lib/b2b/table-controls';

export type TableControls<Row, K extends string> = {
  rows: Row[];
  search: string;
  setSearch: (value: string) => void;
  status: string;
  setStatus: (value: string) => void;
  sort: SortState<K>;
  toggleSortKey: (key: K) => void;
  clearFilters: () => void;
  /** True when search or status narrows the incoming rows. */
  isFiltering: boolean;
};

/**
 * Holds search, status and sort state for one roster table and derives the
 * visible rows. Pass module-level accessors so the memo stays effective.
 */
export function useTableControls<Row, K extends string>({
  rows,
  statuses,
  filterAccessors,
  sortAccessors,
  defaultSort,
}: {
  rows: readonly Row[] | undefined;
  /** Values the status filter offers; anything else in the URL reads as "all". */
  statuses: readonly string[];
  filterAccessors: FilterAccessors<Row>;
  sortAccessors: SortAccessors<Row, K>;
  defaultSort: SortState<K>;
}): TableControls<Row, K> {
  const isStatus = (value: string): value is string => statuses.includes(value);
  const [search, setSearch] = useState('');
  const [status, setStatus] = useQueryParam<string>('status', ALL_STATUSES, isStatus);
  const [sort, setSort] = useState<SortState<K>>(defaultSort);

  const visibleRows = useMemo(() => {
    const source = rows ?? [];
    const filtered = filterRows(source, { search, status }, filterAccessors);
    return sortRows(filtered, sort, sortAccessors);
  }, [rows, search, status, sort, filterAccessors, sortAccessors]);

  const toggleSortKey = useCallback((key: K) => setSort((current) => toggleSort(current, key)), []);
  const clearFilters = useCallback(() => {
    setSearch('');
    setStatus(ALL_STATUSES);
  }, [setStatus]);

  return {
    rows: visibleRows,
    search,
    setSearch,
    status,
    setStatus,
    sort,
    toggleSortKey,
    clearFilters,
    isFiltering: normalizeSearch(search) !== '' || status !== ALL_STATUSES,
  };
}
