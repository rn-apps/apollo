import { defer, from, map } from 'rxjs';
import { facetSummaryGet, type FacetSummaryOut } from '../../api/client';
import { duration, grouped } from '../../core/format';
import { Details, DetailsSource, ItemTarget } from './details';

/** The details of one value of a facet. */
export function facetDetails(value: string, summary: FacetSummaryOut): Details {
  return {
    title: value,
    facts: [
      { key: 'tracks', label: 'Tracks', value: grouped(summary.trackCount) },
      { key: 'albums', label: 'Albums', value: grouped(summary.albumCount) },
      { key: 'length', label: 'Length', value: duration(summary.totalLength) },
    ],
    actions: ['open'],
  };
}

/** Loads a `facet` target from its summary. */
export const facetSource: DetailsSource = {
  load: (target) => {
    const { field, value } = target as Extract<ItemTarget, { kind: 'facet' }>;
    return defer(() =>
      from(
        facetSummaryGet({
          path: { field },
          query: { value },
          throwOnError: true,
        }),
      ),
    ).pipe(map(({ data }) => facetDetails(value, data)));
  },
};
