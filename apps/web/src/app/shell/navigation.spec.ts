import {
  BUILT_SECTIONS,
  NAV_ITEMS,
  NAV_SECTIONS,
  isActiveRoute,
} from './navigation';

describe('navigation model', () => {
  it('S2.5.1: orders sections the way the Music.app sidebar does', () => {
    expect(NAV_SECTIONS.map((section) => section.title)).toEqual([
      null,
      'Library',
      'Admin',
    ]);
  });

  it('S2.5.1: leads with Search then Home, above the Library section', () => {
    expect(NAV_SECTIONS[0]?.items.map((item) => item.label)).toEqual([
      'Search',
      'Home',
    ]);
  });

  it('S2.5.1: orders the Library section Genres, Composers, Albums, Artists, Songs, Playlists', () => {
    expect(NAV_SECTIONS[1]?.items.map((item) => item.label)).toEqual([
      'Genres',
      'Composers',
      'Albums',
      'Artists',
      'Songs',
      'Playlists',
    ]);
  });

  it('S2.5.1: keeps every admin surface in the sidebar, including the newest two', () => {
    // The shell contract forbids a route reachable only from the command
    // palette, so Apple Music and Maintenance must stay listed here.
    expect(NAV_SECTIONS[2]?.items.map((item) => item.label)).toEqual([
      'Errors',
      'Inbox',
      'Jobs',
      'History',
      'Apple Music',
      'Maintenance',
      'Settings',
    ]);
  });

  it('S2.5.1: gives every item a route and at least one icon path', () => {
    for (const item of NAV_ITEMS) {
      expect(item.href.startsWith('/')).toBe(true);
      expect(item.icon.length).toBeGreaterThan(0);
      expect(item.label).not.toHaveLength(0);
    }
  });

  it('S2.5.1: has no duplicate destinations', () => {
    const seen = NAV_ITEMS.map((item) => item.href);
    expect(new Set(seen).size).toBe(seen.length);
  });
});

it('S8.1.3: inbox shown', () => {
  expect(
    BUILT_SECTIONS.flatMap((section) => section.items).map((i) => i.href),
  ).toContain('/inbox');
});

it('S2.5.6: hidden (model)', () => {
  const unbuilt = NAV_ITEMS.filter((item) => item.unbuilt).map((i) => i.href);
  expect(unbuilt).toEqual([
    '/playlists',
    '/errors',
    '/history',
    '/apple',
    '/maintenance',
  ]);
  expect(BUILT_SECTIONS.map((section) => section.title)).toEqual([
    null,
    'Library',
    'Admin',
  ]);
  expect(BUILT_SECTIONS.flatMap((section) => section.items)).toEqual(
    NAV_ITEMS.filter((item) => !unbuilt.includes(item.href)),
  );
});

describe('isActiveRoute', () => {
  it('S2.5.1: matches Home only on the root path', () => {
    expect(isActiveRoute('/', '/')).toBe(true);
    expect(isActiveRoute('/', '/library')).toBe(false);
  });

  it('S2.5.1: does not light Songs up for the facet pages nested beneath it', () => {
    // `/library/genres` and `/library/composers` are their own entries; a
    // prefix match here would highlight two rows at once.
    expect(isActiveRoute('/library', '/library')).toBe(true);
    expect(isActiveRoute('/library', '/library/genres')).toBe(false);
    expect(isActiveRoute('/library', '/library/composers')).toBe(false);
  });

  it('S2.5.1: keeps a facet section active on its detail pages', () => {
    expect(isActiveRoute('/library/composers', '/library/composers/Bach')).toBe(
      true,
    );
    expect(isActiveRoute('/library/genres', '/library/genres/Jazz')).toBe(true);
  });

  it('S2.5.1: keeps admin sections active on their detail pages', () => {
    expect(isActiveRoute('/jobs', '/jobs/abc123')).toBe(true);
    expect(isActiveRoute('/playlists', '/playlists/42')).toBe(true);
  });

  it('S2.5.1: does not match a route that is merely a string prefix', () => {
    expect(isActiveRoute('/album', '/albums')).toBe(false);
  });
});
