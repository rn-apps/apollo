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

/** The API's largest page. */
export const REFILL_PAGE_SIZE = 500;

/**
 * Fetches from the first page until at least `count` rows are held or no page is
 * left, and answers them as one page.
 */
export async function refillPages<T>(
  fetch: (request: GridLoadRequest) => Promise<CursorPage<T>>,
  request: GridLoadRequest,
  count: number,
): Promise<CursorPage<T>> {
  const items: T[] = [];
  let pageToken: string | undefined;
  let page: CursorPage<T>;
  do {
    page = await fetch({ ...request, pageSize: REFILL_PAGE_SIZE, pageToken });
    items.push(...page.items);
    pageToken = page.nextPageToken ?? undefined;
  } while (items.length < count && pageToken !== undefined);
  return { ...page, items };
}
