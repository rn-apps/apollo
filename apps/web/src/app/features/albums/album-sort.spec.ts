import { albumSort, nextAlbumSort, toGridSort } from './album-sort';

it('S5.3.2: sort cycle', () => {
  expect(nextAlbumSort(null, 'year')).toBe('year-');
  expect(nextAlbumSort('year-', 'year')).toBe('year+');
  expect(nextAlbumSort('year+', 'year')).toBeNull();
  expect(nextAlbumSort(null, 'album')).toBe('album+');
  expect(nextAlbumSort('album+', 'album')).toBeNull();
  expect(nextAlbumSort('year+', 'track_count')).toBe('track_count-');
  expect(albumSort('bogus')).toBeNull();
  expect(albumSort('albumartist+')).toBeNull();
  expect(toGridSort('year-')).toEqual([{ key: 'year', direction: 'desc' }]);
});
