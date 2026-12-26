import { GridLoadRequest } from '@rn-forge/ng/data';
import { firstValueFrom } from 'rxjs';
import { fromCursorPages, refillPages } from './cursor-source';

describe('cursor source', () => {
  it('S4.2.1: cursor pages', async () => {
    const fetch = vi.fn().mockResolvedValue({
      items: [1, 2],
      nextPageToken: null,
      totalSize: null,
    });
    const source = fromCursorPages<number>(fetch);
    const request = { pageSize: 2, sort: [], filter: {} };
    const load = source.load(request);
    expect(fetch).not.toHaveBeenCalled();

    expect(await firstValueFrom(load)).toEqual({
      items: [1, 2],
      nextPageToken: undefined,
      totalSize: undefined,
    });
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(fetch).toHaveBeenCalledWith(request);

    fetch.mockResolvedValue({ items: [3], nextPageToken: 't', totalSize: 9 });
    expect(await firstValueFrom(source.load(request))).toEqual({
      items: [3],
      nextPageToken: 't',
      totalSize: 9,
    });
  });

  it('S5.1.4: refill', async () => {
    const rows = Array.from({ length: 1200 }, (_, i) => i);
    const fetch = vi.fn((request: GridLoadRequest) => {
      const start = Number(request.pageToken ?? 0);
      const end = start + request.pageSize;
      return Promise.resolve({
        items: rows.slice(start, end),
        nextPageToken: end < rows.length ? String(end) : null,
        totalSize: rows.length,
      });
    });
    const request = { pageSize: 100, sort: [], filter: {} };

    const some = await refillPages(fetch, request, 700);
    expect(fetch.mock.calls.map(([r]) => [r.pageToken, r.pageSize])).toEqual([
      [undefined, 500],
      ['500', 500],
    ]);
    expect(some).toEqual({
      items: rows.slice(0, 1000),
      nextPageToken: '1000',
      totalSize: 1200,
    });

    const all = await refillPages(fetch, request, 5000);
    expect(all.items).toEqual(rows);
    expect(all.nextPageToken).toBeNull();
  });
});
