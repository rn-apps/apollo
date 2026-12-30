import { CursorPage } from '../../core/cursor-source';
import type { ApolloKey } from '../../core/live/invalidation-keys';
import { MediaItem, MediaTarget, MissingTag, TagValue } from '../media/media';

/** One listed item: its editor target and the field values its columns read. */
export interface MediaRow {
  target: MediaTarget;
  values: Readonly<Record<string, TagValue>>;
  /** A staged file's check state, and the required tags it lacks. */
  state?: MediaItem['check']['state'];
  missing?: readonly MissingTag[];
  /** What fails a library track's checks, in words. */
  findings?: readonly string[];
}

/** A route's own exact-value filters, by parameter name. */
export type ExactFilters = Readonly<Partial<Record<string, string>>>;

/** Where a workspace gets its rows; `query` is a beets query, `sort` beets sort terms. */
export interface MediaListSource {
  readonly kind: MediaTarget['kind'];
  /** Further keys, beside the kind's own, whose change reloads the list. */
  readonly refreshOn?: readonly ApolloKey[];
  /** Whether a search of this list is a plain library query a smart playlist can store. */
  readonly storesQuery?: boolean;
  fetch(
    pageToken: string | null,
    pageSize: number,
    query: string,
    sort: string,
    exact?: ExactFilters,
  ): Promise<CursorPage<MediaRow>>;
}
