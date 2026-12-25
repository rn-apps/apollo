import { facetTracksList } from '../../api/client';
import { MediaListSource } from '../../domain/workspace/media-list';
import { toRow } from '../../domain/workspace/track-row';

/** The tracks carrying one value of a field, as workspace rows. */
export function facetTracksSource(
  field: string,
  value: string,
): MediaListSource {
  return {
    kind: 'track',
    fetch: (pageToken, pageSize, query, sort) =>
      facetTracksList({
        path: { field },
        query: { value, pageToken, pageSize, q: query, sort: sort || null },
        throwOnError: true,
      }).then(({ data }) => ({ ...data, items: data.items.map(toRow) })),
  };
}
