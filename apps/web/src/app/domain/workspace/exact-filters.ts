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

/** What the filter form applies. */
export interface FilterResult {
  filters: Filters;
  exact: ExactFilters;
}
