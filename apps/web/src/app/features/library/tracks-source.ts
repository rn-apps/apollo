import { tracksList } from '../../api/client';
import { MediaListSource } from '../../domain/workspace/media-list';
import { toRow } from '../../domain/workspace/track-row';

/** The library's tracks, from `GET /v1/tracks`, as workspace rows. */
export const tracksSource: MediaListSource = {
  kind: 'track',
  storesQuery: true,
  fetch: (pageToken, pageSize, query, sort, exact) =>
    tracksList({
      query: {
        pageToken,
        pageSize,
        q: query,
        sort: sort || null,
        genre: exact?.['genre'],
        artist: exact?.['artist'],
      },
      throwOnError: true,
    }).then(({ data }) => ({ ...data, items: data.items.map(toRow) })),
};
