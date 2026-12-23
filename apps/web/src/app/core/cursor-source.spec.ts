import { firstValueFrom } from 'rxjs';
import { fromCursorPages } from './cursor-source';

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
});
