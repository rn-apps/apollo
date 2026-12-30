/** A facet row as returned by `GET /facets/{field}`. */
export type FacetRow = { value: string; count: number };

/** Which column the table is sorted by. */
export type SortKey = 'name' | 'count';

/** Sort direction. */
export type SortDirection = 'asc' | 'desc';

/** Full sort state: a column *and* a direction, so both are reachable. */
export type SortState = { key: SortKey; dir: SortDirection };

/** The direction a column takes when first selected: names read A→Z, counts big→small. */
const DEFAULT_DIRECTION: Record<SortKey, SortDirection> = {
  name: 'asc',
  count: 'desc',
};

/**
 * Return the state produced by clicking `key`.
 *
 * Clicking the active column reverses it; clicking another column switches to it
 * at that column's natural direction.
 */
export function toggleSort(current: SortState, key: SortKey): SortState {
  if (current.key !== key) return { key, dir: DEFAULT_DIRECTION[key] };
  return { key, dir: current.dir === 'asc' ? 'desc' : 'asc' };
}

/**
 * Return `rows` sorted by `state`, without mutating the input.
 *
 * Names compare case- and accent-insensitively with numeric awareness, so
 * "Disc 2" follows "Disc 10" correctly and "ábba" sorts with "Abba". Counts tie-break
 * on name so equal counts hold a stable, meaningful order rather than an arbitrary one.
 */
export function sortFacets<T extends FacetRow>(
  rows: readonly T[],
  state: SortState,
): T[] {
  const collator = new Intl.Collator(undefined, {
    sensitivity: 'base',
    numeric: true,
  });
  const sorted = [...rows].sort((left, right) =>
    state.key === 'name'
      ? collator.compare(left.value, right.value)
      : left.count - right.count || collator.compare(left.value, right.value),
  );
  return state.dir === 'asc' ? sorted : sorted.reverse();
}

/** Map sort state to the `aria-sort` value for a given column header. */
export function ariaSort(
  state: SortState,
  key: SortKey,
): 'ascending' | 'descending' | 'none' {
  if (state.key !== key) return 'none';
  return state.dir === 'asc' ? 'ascending' : 'descending';
}

/** The arrow shown in a header, or an empty string when that column is not the sort. */
export function sortArrow(state: SortState, key: SortKey): string {
  if (state.key !== key) return '';
  return state.dir === 'asc' ? ' ↑' : ' ↓';
}
