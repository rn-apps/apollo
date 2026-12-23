import { CursorPage } from '../../core/cursor-source';
import { MediaTarget, TagValue } from '../media/media';

/** One listed item: its editor target and the field values its columns read. */
export interface MediaRow {
  target: MediaTarget;
  values: Readonly<Record<string, TagValue>>;
}

/** Where a workspace gets its rows; `query` is a beets query, `sort` beets sort terms. */
export interface MediaListSource {
  readonly kind: MediaTarget['kind'];
  fetch(
    pageToken: string | null,
    pageSize: number,
    query: string,
    sort: string,
  ): Promise<CursorPage<MediaRow>>;
}
