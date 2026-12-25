import { albumTracksList } from '../../api/client';
import { MediaListSource } from '../../domain/workspace/media-list';
import { toRow } from '../../domain/workspace/track-row';

/** One album's tracks, from `GET /v1/albums/{id}/tracks`, as workspace rows. */
export function albumTracksSource(albumId: string): MediaListSource {
  return {
    kind: 'track',
    fetch: (pageToken, pageSize, query, sort) =>
      albumTracksList({
        path: { album_id: albumId },
        query: { pageToken, pageSize, q: query, sort: sort || null },
        throwOnError: true,
      }).then(({ data }) => ({ ...data, items: data.items.map(toRow) })),
  };
}
