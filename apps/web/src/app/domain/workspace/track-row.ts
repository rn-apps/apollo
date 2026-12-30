import type { TrackOut } from '../../api/client';
import { MediaRow } from './media-list';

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
      has_artwork: track.hasArtwork ?? null,
    },
  };
}
