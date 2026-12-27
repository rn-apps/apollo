import { toRow } from '../workspace/track-row';
import { trackPlayerItem } from './track-item';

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
});
