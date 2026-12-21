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
      albumartist: track.albumartist ?? null,
      genres: track.genres ?? [],
      composers: track.composers ?? [],
      year: track.year ?? null,
      track: track.track ?? null,
      disc: track.disc ?? null,
      length: track.length ?? null,
      bitrate: track.bitrate ?? null,
      format: track.format ?? null,
      labels: track.labels ?? [],
      language: track.language ?? null,
      path: track.path,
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
