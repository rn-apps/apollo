import { toRow } from './track-row';

describe('tracks source', () => {
  it('S5.5.1: row values', () => {
    const row = toRow({
      id: 7,
      path: '/m/a.flac',
      title: 'A',
      artist: 'B',
      album: 'C',
      albumartist: 'D',
      genres: ['Jazz', 'Bop'],
      composers: ['E'],
      year: 1999,
      track: 3,
      disc: 2,
      length: 200,
      bitrate: 320000,
      format: 'FLAC',
      labels: ['L'],
      language: 'en',
    });
    expect(row.target).toEqual({ kind: 'track', id: 7 });
    expect(row.values).toEqual({
      title: 'A',
      artist: 'B',
      album: 'C',
      albumartist: 'D',
      genres: ['Jazz', 'Bop'],
      composers: ['E'],
      year: 1999,
      track: 3,
      disc: 2,
      length: 200,
      bitrate: 320000,
      format: 'FLAC',
      labels: ['L'],
      language: 'en',
      path: '/m/a.flac',
      has_artwork: null,
    });
    expect(toRow({ id: 1, path: '/m/x.flac' }).values).toEqual({
      title: null,
      artist: null,
      album: null,
      albumartist: null,
      genres: [],
      composers: [],
      year: null,
      track: null,
      disc: null,
      length: null,
      bitrate: null,
      format: null,
      labels: [],
      language: null,
      path: '/m/x.flac',
      has_artwork: null,
    });
  });
});
