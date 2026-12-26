/**
 * The primary navigation model: sections, their items, and their icons.
 *
 * Ordering follows the Music.app sidebar — Search and Home stand alone above a
 * Library section, with administrative surfaces grouped below it. Keeping the
 * model here rather than inline in the sidebar means the command palette and
 * the mobile Admin screen enumerate exactly the same routes, so no destination
 * can drift out of one surface while remaining in another.
 *
 * Icons are inline SVG path data rather than a font or sprite: the shell must
 * render correctly with no network access, and `currentColor` strokes inherit
 * the active/inactive colour without a second stylesheet.
 */

/** One navigable destination. */
export type NavItem = {
  /** Route to link to. Every item has a route — nothing here is palette-only. */
  href: string;
  /** Visible label, also the tooltip when the sidebar is collapsed. */
  label: string;
  /** SVG path `d` attributes, drawn stroked in a 24×24 viewBox. */
  icon: string[];
  /**
   * The route still shows the placeholder; the epic that builds the screen
   * removes the mark.
   */
  unbuilt?: true;
};

/** A titled run of items. A `null` title renders as an untitled leading group. */
export type NavSection = {
  title: string | null;
  items: NavItem[];
};

const ICONS = {
  search: ['M11 4a7 7 0 1 0 0 14 7 7 0 0 0 0-14z', 'M16.2 16.2 20.5 20.5'],
  home: [
    'M3.5 10.6 12 3.5l8.5 7.1V19a1.5 1.5 0 0 1-1.5 1.5h-3.6V14h-6.8v6.5H5A1.5 1.5 0 0 1 3.5 19z',
  ],
  genres: [
    'M3.5 11.6 11.6 3.5H18a2.5 2.5 0 0 1 2.5 2.5v6.4l-8.1 8.1z',
    'M15.8 8.2h.01',
  ],
  composers: [
    'M9 17.5V6l10.5-2.5V15',
    'M9 17.5a2.2 2.2 0 1 1-4.4 0 2.2 2.2 0 0 1 4.4 0z',
    'M19.5 15a2.2 2.2 0 1 1-4.4 0 2.2 2.2 0 0 1 4.4 0z',
    'M9 9.5 19.5 7',
  ],
  albums: [
    'M4.5 3.5h15a1 1 0 0 1 1 1v15a1 1 0 0 1-1 1h-15a1 1 0 0 1-1-1v-15a1 1 0 0 1 1-1z',
    'M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8z',
    'M12 11.6h.01',
  ],
  artists: [
    'M12 3.5a2.8 2.8 0 0 1 2.8 2.8v4.6a2.8 2.8 0 1 1-5.6 0V6.3A2.8 2.8 0 0 1 12 3.5z',
    'M5.5 11a6.5 6.5 0 0 0 13 0',
    'M12 17.5v3',
  ],
  songs: [
    'M9 17.5V4.5l9-2v12',
    'M9 17.5a2.2 2.2 0 1 1-4.4 0 2.2 2.2 0 0 1 4.4 0z',
    'M18 14.5a2.2 2.2 0 1 1-4.4 0 2.2 2.2 0 0 1 4.4 0z',
  ],
  playlists: [
    'M3.5 6.5h11',
    'M3.5 11.5h11',
    'M3.5 16.5h7',
    'M17.5 17V8.5l3-.8',
  ],
  errors: ['M12 3.8 2.6 20h18.8z', 'M12 9.5v4.2', 'M12 16.8h.01'],
  inbox: [
    'M3.5 13.2h4.3l1.7 2.6h5l1.7-2.6h4.3',
    'M3.5 13.2 6.3 4.5h11.4l2.8 8.7v5.3a1 1 0 0 1-1 1h-15a1 1 0 0 1-1-1z',
  ],
  jobs: ['M20.5 12a8.5 8.5 0 1 1-2.5-6', 'M20.5 3.5v5h-5'],
  history: [
    'M3.5 12a8.5 8.5 0 1 0 2.7-6.2',
    'M3.5 3.5v4.4h4.4',
    'M12 7.5v5l3.2 1.9',
  ],
  apple: [
    'M12 3.5a8.5 8.5 0 1 0 0 17 8.5 8.5 0 0 0 0-17z',
    'M10.5 15V9.2l5-1.2v5.6',
    'M10.5 15a1.6 1.6 0 1 1-3.2 0 1.6 1.6 0 0 1 3.2 0z',
  ],
  maintenance: [
    'M15.4 4.6a4.6 4.6 0 0 0-6 6L3.5 16.5V20.5h4l5.9-5.9a4.6 4.6 0 0 0 6-6l-3 3-2.9-2.9z',
  ],
  settings: [
    'M12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6z',
    'M19.1 14.6a1.6 1.6 0 0 0 .3 1.8l.1.1a2 2 0 0 1-2.8 2.8l-.1-.1a1.6 1.6 0 0 0-2.7 1.1v.2a2 2 0 0 1-4 0v-.1a1.6 1.6 0 0 0-2.7-1.2l-.1.1a2 2 0 0 1-2.8-2.8l.1-.1a1.6 1.6 0 0 0-1.1-2.7H3a2 2 0 0 1 0-4h.1a1.6 1.6 0 0 0 1.2-2.7l-.1-.1a2 2 0 0 1 2.8-2.8l.1.1a1.6 1.6 0 0 0 2.7-1.1V3a2 2 0 0 1 4 0v.1a1.6 1.6 0 0 0 2.7 1.2l.1-.1a2 2 0 0 1 2.8 2.8l-.1.1a1.6 1.6 0 0 0 1.1 2.7h.2a2 2 0 0 1 0 4h-.1a1.6 1.6 0 0 0-1.5 1z',
  ],
} as const;

/**
 * Every navigable destination, in sidebar order.
 *
 * Apple Music and Maintenance sit in Admin before Settings, although they are
 * not in the Music.app sidebar this order imitates. Items marked `unbuilt` stay
 * in the model and leave every navigation surface until their screen is built.
 */
export const NAV_SECTIONS: NavSection[] = [
  {
    title: null,
    items: [
      { href: '/searches', label: 'Search', icon: [...ICONS.search] },
      { href: '/', label: 'Home', icon: [...ICONS.home] },
    ],
  },
  {
    title: 'Library',
    items: [
      { href: '/library/genres', label: 'Genres', icon: [...ICONS.genres] },
      {
        href: '/library/composers',
        label: 'Composers',
        icon: [...ICONS.composers],
      },
      { href: '/albums', label: 'Albums', icon: [...ICONS.albums] },
      { href: '/library/artists', label: 'Artists', icon: [...ICONS.artists] },
      { href: '/library', label: 'Songs', icon: [...ICONS.songs] },
      {
        href: '/playlists',
        label: 'Playlists',
        icon: [...ICONS.playlists],
        unbuilt: true,
      },
    ],
  },
  {
    title: 'Admin',
    items: [
      {
        href: '/errors',
        label: 'Errors',
        icon: [...ICONS.errors],
        unbuilt: true,
      },
      {
        href: '/inbox',
        label: 'Inbox',
        icon: [...ICONS.inbox],
        unbuilt: true,
      },
      { href: '/jobs', label: 'Jobs', icon: [...ICONS.jobs] },
      {
        href: '/history',
        label: 'History',
        icon: [...ICONS.history],
        unbuilt: true,
      },
      {
        href: '/apple',
        label: 'Apple Music',
        icon: [...ICONS.apple],
        unbuilt: true,
      },
      {
        href: '/maintenance',
        label: 'Maintenance',
        icon: [...ICONS.maintenance],
        unbuilt: true,
      },
      { href: '/settings', label: 'Settings', icon: [...ICONS.settings] },
    ],
  },
];

/**
 * The sections the navigation surfaces show: no unbuilt item, and no section
 * left empty.
 */
export const BUILT_SECTIONS: NavSection[] = NAV_SECTIONS.map((section) => ({
  ...section,
  items: section.items.filter((item) => !item.unbuilt),
})).filter((section) => section.items.length > 0);

/** Flattened destinations, for surfaces that do not render sections. */
export const NAV_ITEMS: NavItem[] = NAV_SECTIONS.flatMap(
  (section) => section.items,
);

/**
 * Whether `href` is the destination the current path belongs to.
 *
 * Exact-match routes are listed explicitly because several destinations are
 * prefixes of others: `/library` must not light up for `/library/genres`, which
 * is its own entry, and `/` is a prefix of everything.
 *
 * @param href - The candidate navigation target.
 * @param pathname - The current `URL.pathname`.
 */
export function isActiveRoute(href: string, pathname: string): boolean {
  if (href === '/' || href === '/library') return pathname === href;
  return pathname === href || pathname.startsWith(`${href}/`);
}
