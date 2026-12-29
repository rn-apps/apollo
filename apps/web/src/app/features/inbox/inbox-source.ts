import { Signal, signal } from '@angular/core';
import {
  InboxFileOut,
  inboxList,
  InboxListData,
  InboxPage,
} from '../../api/client';
import { MediaListSource, MediaRow } from '../../domain/workspace/media-list';

type InboxQuery = NonNullable<InboxListData['query']>;
export type InboxState = NonNullable<InboxQuery['state']>;
export type InboxMissing = NonNullable<InboxQuery['missing']>;

/** The check states the API knows. */
const STATES: readonly InboxState[] = ['ready', 'needs-tags', 'unreadable'];

/** The required tags, in the API's order, with the API's labels. */
export const REQUIRED_TAGS: readonly { key: InboxMissing; label: string }[] = [
  { key: 'title', label: 'Title' },
  { key: 'album', label: 'Album' },
  { key: 'albumartist', label: 'Album artist' },
  { key: 'artist', label: 'Artists' },
  { key: 'genres', label: 'Genres' },
  { key: 'composers', label: 'Composers' },
  { key: 'language', label: 'Language' },
];

/** The state, if the API knows it. */
export const knownState = (value: string | null | undefined) =>
  STATES.find((state) => state === value) ?? null;

/** The required tag of a key, if there is one. */
export const requiredTag = (key: string | null | undefined) =>
  REQUIRED_TAGS.find((tag) => tag.key === key) ?? null;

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
      source: file.source ?? null,
      jobId: file.jobId ?? null,
    },
    state: file.check.state,
    missing: file.check.missing.map(
      (key) => requiredTag(key) ?? { key, label: key },
    ),
  };
}

/** The check counts of the whole inbox. */
export type InboxCounts = Pick<InboxPage, 'states' | 'missing'>;

export interface InboxSource extends MediaListSource {
  /** The last answer's counts; null before the first. */
  readonly counts: Signal<InboxCounts | null>;
}

/** The staged files, from `GET /v1/inbox`, as workspace rows. */
export function createInboxSource(): InboxSource {
  const counts = signal<InboxCounts | null>(null);
  return {
    kind: 'inbox',
    counts: counts.asReadonly(),
    fetch: (pageToken, pageSize, query, sort, exact) =>
      inboxList({
        query: {
          pageToken,
          pageSize,
          q: query,
          sort: sort || null,
          state: knownState(exact?.['state']) ?? undefined,
          missing: requiredTag(exact?.['missing'])?.key,
        },
        throwOnError: true,
      }).then(({ data }) => {
        counts.set({ states: data.states, missing: data.missing });
        return { ...data, items: data.items.map(toRow) };
      }),
  };
}
