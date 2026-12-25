import { tracksList } from '../../api/client';
import { MediaListSource } from '../../domain/workspace/media-list';
import { toRow } from '../../domain/workspace/track-row';

/** The library's tracks, from `GET /v1/tracks`, as workspace rows. */
export const tracksSource: MediaListSource = {
  kind: 'track',
  fetch: (pageToken, pageSize, query, sort) =>
    tracksList({
      query: { pageToken, pageSize, q: query, sort: sort || null },
      throwOnError: true,
    }).then(({ data }) => ({ ...data, items: data.items.map(toRow) })),
};
