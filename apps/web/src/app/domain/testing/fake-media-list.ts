import { CursorPage } from '../../core/cursor-source';
import { MediaTarget } from '../media/media';
import { MediaListSource, MediaRow } from '../workspace/media-list';

/** What a fake media list holds; defaults to three track rows. */
export interface FakeMediaListOptions {
  kind?: MediaTarget['kind'];
  rows?: MediaRow[];
  /** When set, every fetch rejects with it. */
  error?: unknown;
}

/** A fake source that records every fetch. */
export interface FakeMediaList extends MediaListSource {
  /** Every fetch in order. */
  readonly calls: {
    pageToken: string | null;
    pageSize: number;
    query: string;
    sort: string;
  }[];
}

/** `count` rows of a kind with predictable values. */
export function fakeMediaRows(
  kind: MediaTarget['kind'],
  count: number,
): MediaRow[] {
  return Array.from({ length: count }, (_, i): MediaRow => {
    if (kind === 'track') {
      return {
        target: { kind: 'track', id: i + 1 },
        values: {
          title: `Track ${i}`,
          artist: `Artist ${i}`,
          album: `Album ${i}`,
          year: 2000 + i,
          length: 180 + i,
          genres: ['Jazz', 'Bop'],
        },
      };
    }
    const path = `inbox/${i}.flac`;
    return {
      target: { kind: 'inbox', path },
      values: {
        path,
        title: `File ${i}`,
        artist: `Artist ${i}`,
        album: `Album ${i}`,
        format: 'FLAC',
      },
    };
  });
}

/** A paged in-memory source; records its calls but neither filters nor sorts. */
export function createFakeMediaList(
  options: FakeMediaListOptions = {},
): FakeMediaList {
  const kind = options.kind ?? 'track';
  const rows = options.rows ?? fakeMediaRows(kind, 3);
  const calls: FakeMediaList['calls'] = [];
  return {
    kind,
    calls,
    fetch(pageToken, pageSize, query, sort): Promise<CursorPage<MediaRow>> {
      calls.push({ pageToken, pageSize, query, sort });
      if (options.error !== undefined) return Promise.reject(options.error); // NOSONAR: specs reject with plain problem objects, as the client does
      const start = pageToken === null ? 0 : Number(pageToken);
      const end = start + pageSize;
      return Promise.resolve({
        items: rows.slice(start, end),
        nextPageToken: end < rows.length ? String(end) : null,
        totalSize: rows.length,
      });
    },
  };
}
