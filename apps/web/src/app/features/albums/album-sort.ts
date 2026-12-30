import type { SortState } from '@rn-forge/ng/data';
import { fromBeetsSort } from '../../domain/workspace/sort';
import type { SortOrder } from '../../domain/workspace/sort-menu';

/** The sort terms each sortable header steps through, before the default. */
const CYCLES: Record<string, readonly string[]> = {
  album: ['album+'],
  year: ['year-', 'year+'],
  track_count: ['track_count-'],
};

/** The orders the phone's Sort menu offers. */
export const ALBUM_ORDERS: SortOrder[] = [
  { label: 'Default order', term: null },
  { label: 'Album', term: 'album+' },
  { label: 'Newest first', term: 'year-' },
  { label: 'Oldest first', term: 'year+' },
  { label: 'Most tracks', term: 'track_count-' },
];

/** The API sort term when it is one of the sortable headers', else null (the default order). */
export function albumSort(term: string | null): string | null {
  return term !== null && Object.values(CYCLES).flat().includes(term)
    ? term
    : null;
}

/** The grid's sort state for an API term; `[]` for the default order. */
export function toGridSort(term: string | null): SortState[] {
  return fromBeetsSort(albumSort(term));
}

/** The term after a click on `key`: the next in its cycle, or null after the last. */
export function nextAlbumSort(
  current: string | null,
  key: string,
): string | null {
  const cycle = CYCLES[key] ?? [];
  return cycle[cycle.indexOf(current ?? '') + 1] ?? null;
}
