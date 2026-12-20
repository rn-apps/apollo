import { tracksList, type TrackOut } from '../../api/client';
import { MediaListSource, MediaRow } from '../../domain/workspace/media-list';

/** A track as a workspace row: its editor target and the `library` column values. */
export function toRow(track: TrackOut): MediaRow {
  return {
    target: { kind: 'track', id: track.id },
    values: {
      title: track.title ?? null,
      artist: track.artist ?? null,
      album: track.album ?? null,
      year: track.year ?? null,
      length: track.length ?? null,
      genres: track.genres ?? [],
    },
  };
}

/** The library's tracks, from `GET /v1/tracks`, as workspace rows. */
export const tracksSource: MediaListSource = {
  kind: 'track',
  fetch: (pageToken, pageSize, query, sort) =>
    tracksList({
      query: { pageToken, pageSize, q: query, sort: sort || null },
      throwOnError: true,
    }).then(({ data }) => ({ ...data, items: data.items.map(toRow) })),
};
