import { GridLoadRequest, GridPage, GridSource } from '@rn-forge/ng/data';
import { defer, from, map } from 'rxjs';

/** One page as apollo's list endpoints answer it. */
export interface CursorPage<T> {
  items: readonly T[];
  nextPageToken?: string | null;
  totalSize?: number | null;
}

/** Adapts a cursor-paged fetch to ngkit's GridSource; null token and total become absent. */
export function fromCursorPages<T>(
  fetch: (request: GridLoadRequest) => Promise<CursorPage<T>>,
): GridSource<T> {
  return {
    load: (request) =>
      defer(() => from(fetch(request))).pipe(
        map((page): GridPage<T> => ({
          items: page.items,
          nextPageToken: page.nextPageToken ?? undefined,
          totalSize: page.totalSize ?? undefined,
        })),
      ),
  };
}
