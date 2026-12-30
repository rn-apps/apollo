import type { UrlState } from '../../core/url-state';
import { ExactFilters } from './media-list';
import { FilterField, Filters } from './query-filters';

/**
 * The exact-value filters, by URL parameter: each one's filter field, which is
 * also its facet. An *exact* value is the URL's; a *term* is a "contains"
 * filter in `q`.
 */
export const EXACT_FILTERS = {
  genre: 'genres',
  artist: 'albumartist',
} as const satisfies Record<string, FilterField>;

export type ExactName = keyof typeof EXACT_FILTERS;

/** The filter fields that suggest the library's values; each is also a facet. */
export const SUGGESTED_FIELDS: ReadonlySet<string> = new Set<string>(
  Object.values(EXACT_FILTERS),
);

/** What the filter form applies. */
export interface FilterResult {
  filters: Filters;
  exact: ExactFilters;
}

/** The listed URL params that are set. */
export function readExact(
  url: UrlState,
  names: readonly ExactName[],
): ExactFilters {
  const exact: Partial<Record<ExactName, string>> = {};
  for (const name of names) {
    const value = url[name]();
    if (value?.trim()) exact[name] = value;
  }
  return exact;
}
