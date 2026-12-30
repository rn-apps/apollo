import { toRow } from '../workspace/track-row';
import { playerItem, trackPlayerItem } from './track-item';

describe('track item', () => {
  it('S5.6.3: track item', () => {
    const row = toRow({
      id: 7,
      title: 'So What',
      artist: 'Miles Davis',
      path: '/m/a/07.flac',
    });
    expect(trackPlayerItem(row)).toEqual({
      key: 'track:7',
      title: 'So What',
      artist: 'Miles Davis',
      src: '/v1/tracks/7/audio',
      artworkSrc: '/v1/tracks/7/artwork',
    });

    const untitled = trackPlayerItem(toRow({ id: 8, path: '/m/a/01 x.flac' }));
    expect(untitled.title).toBe('01 x.flac');
    expect(untitled.artist).toBe('');
  });

  it('S8.1.3: player item', () => {
    const row = toRow({ id: 7, title: 'So What', path: '/m/a/07.flac' });
    expect(playerItem(row)).toEqual(trackPlayerItem(row));
    expect(
      playerItem({
        target: { kind: 'inbox', path: 'a/01 x.flac' },
        values: { title: null, path: 'a/01 x.flac', has_artwork: false },
      }),
    ).toEqual({
      key: 'inbox:a/01 x.flac',
      title: '01 x.flac',
      artist: '',
      src: '/v1/inbox/audio?path=a%2F01%20x.flac',
      artworkSrc: null,
    });
  });
});
