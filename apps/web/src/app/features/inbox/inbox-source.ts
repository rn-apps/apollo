import { InboxFileOut, inboxList } from '../../api/client';
import { MediaListSource, MediaRow } from '../../domain/workspace/media-list';

/** A staged file as a workspace row: its editor target and the `inbox` column values. */
function toRow(file: InboxFileOut): MediaRow {
  return {
    target: { kind: 'inbox', path: file.path },
    values: {
      title: file.title ?? null,
      name: file.name,
      artist: file.artist ?? null,
      album: file.album ?? null,
      format: file.format ?? null,
      length: file.length ?? null,
      path: file.path,
      has_artwork: file.hasArtwork ?? null,
      error: file.error ?? null,
    },
  };
}

/** The staged files, from `GET /v1/inbox`, as workspace rows. */
export const inboxSource: MediaListSource = {
  kind: 'inbox',
  fetch: (pageToken, pageSize, query, sort) =>
    inboxList({
      query: { pageToken, pageSize, q: query, sort: sort || null },
      throwOnError: true,
    }).then(({ data }) => ({ ...data, items: data.items.map(toRow) })),
};
