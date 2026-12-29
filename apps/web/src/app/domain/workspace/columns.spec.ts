import { COLUMN_SETS, defaultColumnState, SORT_ORDERS } from './columns';

describe('columns', () => {
  it('S5.5.1: catalogue', () => {
    const lib = COLUMN_SETS.library;
    const ids = lib.map((c) => c.id);
    expect(ids).toEqual([
      'title',
      'album',
      'year',
      'genres',
      'bitrate',
      'length',
      'artist',
      'format',
      'albumartist',
      'composers',
      'track',
      'disc',
      'labels',
      'language',
      'path',
    ]);
    expect(new Set(ids).size).toBe(15);
    expect(lib.filter((c) => c.visible).map((c) => c.id)).toEqual([
      'title',
      'album',
      'year',
      'genres',
      'length',
    ]);
    expect(lib.filter((c) => !c.sortable).map((c) => c.id)).toEqual([
      'genres',
      'composers',
      'labels',
    ]);
    const state = defaultColumnState('library');
    expect(state).toHaveLength(15);
    expect(state[0]).toEqual({ id: 'title', visible: true, width: '5fr' });
    expect(state.filter((c) => !c.visible)).toHaveLength(10);
    const inbox = COLUMN_SETS.inbox;
    expect(inbox.map((c) => c.id)).toEqual([
      'artwork',
      'title',
      'album',
      'check',
      'length',
      'name',
      'format',
      'path',
      'source',
      'jobId',
    ]);
    expect(inbox.filter((c) => c.visible).map((c) => c.id)).toEqual([
      'artwork',
      'title',
      'album',
      'check',
      'length',
    ]);
    expect(inbox.filter((c) => !c.hideable).map((c) => c.id)).toEqual([
      'artwork',
      'title',
    ]);
    expect(inbox[0]).toMatchObject({
      header: 'Artwork',
      cell: 'artwork',
      width: '40px',
      sortable: false,
    });
  });

  it('S5.3.3: album set', () => {
    const set = COLUMN_SETS.album;
    expect(set.map((c) => c.id)).toEqual([
      'track',
      'disc',
      'title',
      'artist',
      'length',
    ]);
    expect(set.filter((c) => !c.visible).map((c) => c.id)).toEqual(['artist']);
    expect(set.filter((c) => !c.hideable).map((c) => c.id)).toEqual(['title']);
  });

  it('S4.2.11: options', () => {
    const none = { label: 'Default order', term: null };
    const title = { label: 'Title', term: 'title+' };
    const artist = { label: 'Artist', term: 'artist+' };
    const album = { label: 'Album', term: 'album+' };
    const longest = { label: 'Longest first', term: 'length-' };
    const library = [
      none,
      title,
      artist,
      album,
      { label: 'Newest first', term: 'year-' },
      { label: 'Oldest first', term: 'year+' },
      longest,
    ];
    expect(SORT_ORDERS).toEqual({
      library,
      errors: library,
      album: [none, title, artist, longest],
      inbox: [none, title, album, longest],
      playlist: [
        { label: 'Playlist order', term: null },
        title,
        artist,
        album,
        longest,
      ],
    });
  });
});
