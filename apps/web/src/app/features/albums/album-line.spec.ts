import type { AlbumOut } from '../../api/client';
import { albumLine } from './album-line';

it('S5.3.6: line', () => {
  const line = (extra: Partial<AlbumOut>) =>
    albumLine({
      albumartist: 'Alice Coltrane',
      year: 1971,
      trackCount: 5,
      ...extra,
    } as AlbumOut);
  expect(line({})).toBe('Alice Coltrane · 1971 · 5 tracks');
  expect(line({ year: null })).toBe('Alice Coltrane · 5 tracks');
  expect(line({ albumartist: null, year: null, trackCount: 1 })).toBe(
    '1 track',
  );
});
