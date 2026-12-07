'use client';

/**
 * Sortable column heading (Dec 6, #120): click to sort, click again to
 * reverse; the arrow shows the current sort.
 */
import { useMemo, useState } from 'react';
import { cn } from '@/lib/cn';
import { nextSort, sortRows, type SortState, type SortValue } from '@/lib/tableSort';

export function useSortedRows<T, K extends string>(
  rows: readonly T[],
  get: (row: T, key: K) => SortValue,
  defaults: readonly K[]
) {
  const [sort, setSort] = useState<SortState<K>>(null);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const sorted = useMemo(() => sortRows(rows, get, sort, defaults), [rows, sort, defaults.join('|')]);
  return { sorted, sort, onSort: (key: K) => setSort((cur) => nextSort(cur, key)) };
}

export function SortHeader<K extends string>({
  label,
  sortKey,
  sort,
  onSort,
  className,
}: {
  label: string;
  sortKey: K;
  sort: SortState<K>;
  onSort: (key: K) => void;
  className?: string;
}) {
  const active = sort?.key === sortKey;
  const dir = active ? sort!.dir : null;
  return (
    <th scope="col" aria-sort={dir === 'asc' ? 'ascending' : dir === 'desc' ? 'descending' : 'none'} className={cn('px-2 py-2 text-left font-semibold', className)}>
      <button
        type="button"
        className={cn('sort-head -my-1.5 inline-flex min-h-[28px] items-center gap-1 rounded hover:text-white', active ? 'text-white' : 'text-slate-400')}
        onClick={() => onSort(sortKey)}
        data-testid={`sort-${sortKey}`}
        title={`Sort by ${label.toLowerCase()}`}
      >
        {label}
        <span aria-hidden className={cn('text-[10px]', !active && 'opacity-30')}>
          {dir === 'desc' ? '▼' : '▲'}
        </span>
      </button>
    </th>
  );
}

/** For lists that are not tables: "Sort: Name ▲ · Campus · Grade". */
export function SortButtons<K extends string>({
  options,
  sort,
  onSort,
  className,
}: {
  options: { key: K; label: string }[];
  sort: SortState<K>;
  onSort: (key: K) => void;
  className?: string;
}) {
  return (
    <div className={cn('flex flex-wrap items-center gap-1 text-xs', className)} role="group" aria-label="Sort">
      <span className="mr-1 text-slate-500">Sort:</span>
      {options.map((o) => {
        const active = sort?.key === o.key;
        return (
          <button
            key={o.key}
            type="button"
            aria-pressed={active}
            data-testid={`sort-${o.key}`}
            onClick={() => onSort(o.key)}
            className={cn(
              'sort-head inline-flex min-h-[28px] items-center gap-1 rounded-lg border px-2',
              active ? 'border-brand-400/50 text-white' : 'border-white/10 text-slate-400 hover:text-white'
            )}
          >
            {o.label}
            <span aria-hidden className={cn('text-[10px]', !active && 'opacity-30')}>
              {active && sort!.dir === 'desc' ? '▼' : '▲'}
            </span>
          </button>
        );
      })}
    </div>
  );
}
