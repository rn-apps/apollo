import { joinArtists, splitArtists } from './artists';

describe('artists', () => {
  it('S6.5.1: split and join', () => {
    const cases: [string, string[], string[], string][] = [
      ['A, B feat. C', ['A', 'B'], ['C'], 'A, B Feat. C'],
      ['A ft. B', ['A'], ['B'], 'A Feat. B'],
      ['A Featuring B', ['A'], ['B'], 'A Feat. B'],
      ['A featuring B, C', ['A'], ['B', 'C'], 'A Feat. B, C'],
      ['A feat. B ft. C', ['A'], ['B', 'C'], 'A Feat. B, C'],
      ['Feather', ['Feather'], [], 'Feather'],
      ['A feat B', ['A feat B'], [], 'A feat B'],
      ['Feat. C', [], ['C'], 'Feat. C'],
      ['', [], [], ''],
    ];
    for (const [tag, main, featured, joined] of cases) {
      expect(splitArtists(tag), tag).toEqual({ main, featured });
      expect(joinArtists({ main, featured }), tag).toBe(joined);
    }
  });
});
