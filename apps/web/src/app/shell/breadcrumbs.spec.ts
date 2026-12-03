import { buildTrail } from './breadcrumbs';

const at = (path: string) => new URL(path, 'http://localhost');

describe('buildTrail', () => {
  it('S2.5.1: names the dashboard at the root', () => {
    expect(buildTrail(at('/'))).toEqual([{ label: 'Dashboard' }]);
  });

  it('S2.5.1: describes the unfiltered track grid', () => {
    expect(buildTrail(at('/library'))).toEqual([
      { label: 'Library' },
      { label: 'Tracks' },
    ]);
  });

  it('S2.5.1: adds a query crumb that links back to the unfiltered grid', () => {
    expect(buildTrail(at('/library?q=genre%3AJazz'))).toEqual([
      { label: 'Library' },
      { label: 'Tracks', href: '/library' },
      { label: '"genre:Jazz"' },
    ]);
  });

  it('S2.5.1: truncates a long query rather than overflowing the hero', () => {
    const trail = buildTrail(at(`/library?q=${'x'.repeat(80)}`));
    expect(trail[2]?.label).toHaveLength(42);
    expect(trail[2]?.label.endsWith('…"')).toBe(true);
  });

  it('S2.5.1: links the facet index from a facet value', () => {
    expect(buildTrail(at('/library/artists/Miles%20Davis'))).toEqual([
      { label: 'Library' },
      { label: 'Artists', href: '/library/artists' },
      { label: 'Miles Davis' },
    ]);
    expect(buildTrail(at('/library/genres/Jazz'))).toEqual([
      { label: 'Library' },
      { label: 'Genres', href: '/library/genres' },
      { label: 'Jazz' },
    ]);
    expect(buildTrail(at('/library/artists/Bj%C3%B6rk'))).toEqual([
      { label: 'Library' },
      { label: 'Artists', href: '/library/artists' },
      { label: 'Björk' },
    ]);
  });

  it('S2.5.1: leaves a facet index itself unlinked', () => {
    expect(buildTrail(at('/library/artists'))).toEqual([
      { label: 'Library' },
      { label: 'Artists' },
    ]);
  });

  it('S2.5.1: prefers a supplied label over the raw identifier', () => {
    expect(
      buildTrail(at('/albums/42'), { albumTitle: 'Kind of Blue' }),
    ).toEqual([
      { label: 'Library' },
      { label: 'Albums', href: '/albums' },
      { label: 'Kind of Blue' },
    ]);
    expect(
      buildTrail(at('/playlists/abc'), { playlistName: 'Late night' }),
    ).toEqual([
      { label: 'Library' },
      { label: 'Playlists', href: '/playlists' },
      { label: 'Late night' },
    ]);
  });

  it('S2.5.1: falls back to the identifier while a label is still loading', () => {
    const albumTrail = buildTrail(at('/albums/42'));
    expect(albumTrail[albumTrail.length - 1]).toEqual({ label: '42' });
  });

  it('S2.5.1: renders Admin as text because it is a grouping, not a route', () => {
    const trail = buildTrail(at('/errors'));
    expect(trail).toEqual([{ label: 'Admin' }, { label: 'Errors' }]);
    expect(trail[0]?.href).toBeUndefined();
  });

  it('S2.5.1: links the jobs list from one job', () => {
    expect(buildTrail(at('/jobs/xyz'), { jobLabel: 'scan #12' })).toEqual([
      { label: 'Admin' },
      { label: 'Jobs', href: '/jobs' },
      { label: 'scan #12' },
    ]);
  });

  it('S2.5.1: never links the final crumb', () => {
    for (const path of [
      '/',
      '/library',
      '/library?q=a',
      '/albums/1',
      '/settings',
      '/jobs/x',
    ]) {
      const trail = buildTrail(at(path));
      expect(trail[trail.length - 1]?.href).toBeUndefined();
    }
  });

  it('S2.5.1: places search under Library', () => {
    expect(buildTrail(at('/searches'))).toEqual([
      { label: 'Library' },
      { label: 'Search' },
    ]);
  });
});
