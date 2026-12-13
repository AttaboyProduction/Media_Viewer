import { t } from '../i18n'

export type SortDirection = 'asc' | 'desc'

export interface SortableThProps<K extends string> {
  label: string
  columnKey: K
  sortKey: K | null
  direction: SortDirection
  onSort: (key: K) => void
}

export function SortableTh<K extends string>({
  label,
  columnKey,
  sortKey,
  direction,
  onSort,
}: SortableThProps<K>) {
  const active = sortKey === columnKey
  return (
    <th
      className={`sortable-th${active ? ' sorted' : ''}`}
      onClick={() => onSort(columnKey)}
      role="button"
      tabIndex={0}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault()
          onSort(columnKey)
        }
      }}
      aria-sort={active ? (direction === 'asc' ? 'ascending' : 'descending') : 'none'}
      title={t('Sort by column')}
    >
      {label}
      <span className="sort-arrow">{active ? (direction === 'asc' ? ' ▲' : ' ▼') : ' ↕'}</span>
    </th>
  )
}

/** Cycle asc -> desc -> off. */
export function nextColumnSort<K extends string>(
  prev: { key: K; direction: SortDirection } | null,
  key: K,
): { key: K; direction: SortDirection } | null {
  if (prev && prev.key === key) {
    return prev.direction === 'asc' ? { key, direction: 'desc' } : null
  }
  return { key, direction: 'asc' }
}

export function applyColumnDirection<T>(
  rows: T[],
  sort: { key: string; direction: SortDirection } | null,
  compare: (a: T, b: T) => number,
): T[] {
  if (!sort) return rows
  const sorted = [...rows].sort(compare)
  if (sort.direction === 'desc') sorted.reverse()
  return sorted
}

/** Wrapper that captures a non-null sort for useMemo closures. */
export function columnSortCompare<T, K extends string>(
  sort: { key: K; direction: SortDirection },
  compare: (a: T, b: T, key: K) => number,
): (a: T, b: T) => number {
  return (a, b) => compare(a, b, sort.key)
}

export default SortableTh
