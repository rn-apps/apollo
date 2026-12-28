import { COLUMN_SETS, defaultColumnState } from './columns';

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
      'bitrate',
      'length',
    ]);
    expect(lib.filter((c) => !c.sortable).map((c) => c.id)).toEqual([
      'genres',
      'composers',
      'labels',
    ]);
    const state = defaultColumnState('library');
    expect(state).toHaveLength(15);
    expect(state[0]).toEqual({ id: 'title', visible: true, width: '2fr' });
    expect(state.filter((c) => !c.visible)).toHaveLength(9);
    expect(COLUMN_SETS.inbox.map((c) => c.id)).toEqual([
      'path',
      'title',
      'artist',
      'album',
      'format',
    ]);
    expect(COLUMN_SETS.inbox.every((c) => c.visible)).toBe(true);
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
    expect(set.every((c) => c.visible)).toBe(true);
    expect(set.filter((c) => !c.hideable).map((c) => c.id)).toEqual(['title']);
  });
});
