import { facetDetails } from './facet-details';

describe('facet details', () => {
  it('S5.4.3: facts', () => {
    const details = facetDetails('Jazz', {
      field: 'genres',
      value: 'Jazz',
      trackCount: 12,
      albumCount: 3,
      totalLength: 3725,
    });
    expect(details.title).toBe('Jazz');
    expect(details.facts).toEqual([
      { key: 'tracks', label: 'Tracks', value: '12' },
      { key: 'albums', label: 'Albums', value: '3' },
      { key: 'length', label: 'Length', value: '1:02:05' },
    ]);
    expect(details.actions).toEqual(['open']);
    expect('artworkUrl' in details).toBe(false);
  });
});
