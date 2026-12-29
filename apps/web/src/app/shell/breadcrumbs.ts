/**
 * Build the clickable breadcrumb trail shown in the page hero.
 *
 * Pure and URL-derived so it stays consistent with the address bar, which
 * remains the source of truth for catalog state. A crumb without an `href` is a
 * grouping rather than a page — `Admin` has no route of its own and must not be
 * rendered as a link, and the last crumb is always the current page.
 */

/** One segment of the trail. Omit `href` for groupings and the current page. */
export type Crumb = {
  label: string;
  href?: string;
};

/**
 * Labels a route knows but the URL does not carry, such as an album title.
 * While these are still loading the raw identifier is shown, never a blank.
 */
export type TrailContext = {
  albumTitle?: string;
  playlistName?: string;
  jobLabel?: string;
};

const ADMIN_PAGES: Record<string, string> = {
  errors: 'Errors',
  inbox: 'Inbox',
  jobs: 'Jobs',
  history: 'History',
  apple: 'Apple Music',
  maintenance: 'Maintenance',
  settings: 'Settings',
};

const LIBRARY_FACETS: Record<string, string> = {
  artists: 'Artists',
  genres: 'Genres',
  composers: 'Composers',
};

/** Shorten a query for display without hiding that it was truncated. */
function quote(query: string): string {
  const trimmed = query.trim();
  return trimmed.length > 40 ? `"${trimmed.slice(0, 39)}…"` : `"${trimmed}"`;
}

function libraryTrail(segments: string[], url: URL): Crumb[] {
  const [, facet, value] = segments;
  const facetLabel = facet ? LIBRARY_FACETS[facet] : undefined;
  if (facet && facetLabel) {
    if (!value) return [{ label: 'Library' }, { label: facetLabel }];
    return [
      { label: 'Library' },
      { label: facetLabel, href: `/library/${facet}` },
      { label: decodeURIComponent(value) },
    ];
  }
  const query = url.searchParams.get('q');
  if (query) {
    return [
      { label: 'Library' },
      { label: 'Songs', href: '/library' },
      { label: quote(query) },
    ];
  }
  return [{ label: 'Library' }, { label: 'Songs' }];
}

function albumTrail(segments: string[], context: TrailContext): Crumb[] {
  const [, id] = segments;
  if (!id) return [{ label: 'Library' }, { label: 'Albums' }];
  return [
    { label: 'Library' },
    { label: 'Albums', href: '/albums' },
    { label: context.albumTitle ?? id },
  ];
}

function playlistTrail(segments: string[], context: TrailContext): Crumb[] {
  const [, id] = segments;
  if (!id) return [{ label: 'Library' }, { label: 'Playlists' }];
  return [
    { label: 'Library' },
    { label: 'Playlists', href: '/playlists' },
    { label: context.playlistName ?? id },
  ];
}

function adminTrail(
  root: string,
  segments: string[],
  context: TrailContext,
): Crumb[] {
  const [, id] = segments;
  const label = ADMIN_PAGES[root] ?? root;
  // `Admin` is a grouping in the rail, not a route: no href, so it renders as
  // plain text rather than a link that would 404.
  if (!id) return [{ label: 'Admin' }, { label }];
  return [
    { label: 'Admin' },
    { label, href: `/${root}` },
    { label: context.jobLabel ?? id },
  ];
}

/**
 * Return the trail for one URL.
 *
 * @param url - The current location; query state participates in the trail.
 * @param context - Human labels for identifiers the URL cannot supply.
 * @returns Crumbs from root to current page, the last of which is never a link.
 */
export function buildTrail(url: URL, context: TrailContext = {}): Crumb[] {
  const segments = url.pathname.split('/').filter(Boolean);
  if (segments.length === 0) return [{ label: 'Dashboard' }];
  const root = segments[0] ?? '';
  if (root === 'library') return libraryTrail(segments, url);
  if (root === 'albums') return albumTrail(segments, context);
  if (root === 'playlists') return playlistTrail(segments, context);
  if (root === 'searches') return [{ label: 'Library' }, { label: 'Search' }];
  if (root === 'inbox' && segments[1] === 'promote') {
    return [{ label: 'Inbox', href: '/inbox' }, { label: 'Promote' }];
  }
  if (root === 'inbox' && segments[1] === 'parse') {
    return [{ label: 'Inbox', href: '/inbox' }, { label: 'Parse tags' }];
  }
  if (root === 'settings' && segments[1] === 'annotations') {
    return [
      { label: 'Admin' },
      { label: 'Settings', href: '/settings' },
      { label: 'Annotations' },
    ];
  }
  if (root in ADMIN_PAGES) return adminTrail(root, segments, context);
  return [{ label: root }];
}
