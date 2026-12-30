import {
  ALBUM_ORDERS,
  albumSort,
  nextAlbumSort,
  toGridSort,
} from './album-sort';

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

it('S5.3.6: orders', () => {
  expect(ALBUM_ORDERS).toEqual([
    { label: 'Default order', term: null },
    { label: 'Album', term: 'album+' },
    { label: 'Newest first', term: 'year-' },
    { label: 'Oldest first', term: 'year+' },
    { label: 'Most tracks', term: 'track_count-' },
  ]);
  for (const { term } of ALBUM_ORDERS) {
    if (term !== null) expect(albumSort(term)).toBe(term);
  }
});
