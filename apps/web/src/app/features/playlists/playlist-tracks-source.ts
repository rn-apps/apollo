import { playlistsTracksList } from '../../api/client';
import { MediaListSource } from '../../domain/workspace/media-list';
import { toRow } from '../../domain/workspace/track-row';

/** One playlist's tracks, from `GET /v1/playlists/{id}/tracks`, as workspace rows. */
export function playlistTracksSource(playlistId: string): MediaListSource {
  return {
    kind: 'track',
    refreshOn: ['playlists'],
    fetch: (pageToken, pageSize, query, sort) =>
      playlistsTracksList({
        path: { playlist_id: playlistId },
        query: { pageToken, pageSize, q: query, sort: sort || null },
        throwOnError: true,
      }).then(({ data }) => ({
        ...data,
        items: data.items.map((track) => {
          const row = toRow(track);
          return {
            ...row,
            values: { ...row.values, position: track.position },
          };
        }),
      })),
  };
}
