/** A facet page: its route slug, the API field it counts and its words. */
export interface Facet {
  slug: 'artists' | 'genres' | 'composers';
  field: string;
  title: string;
  label: string;
}

/** The facet pages of the library. */
export const FACETS: Readonly<Record<Facet['slug'], Facet>> = {
  artists: {
    slug: 'artists',
    field: 'albumartist',
    title: 'Artists',
    label: 'artists',
  },
  genres: {
    slug: 'genres',
    field: 'genres',
    title: 'Genres',
    label: 'genres',
  },
  composers: {
    slug: 'composers',
    field: 'composers',
    title: 'Composers',
    label: 'composers',
  },
};

/**
 * The drill-down URL of a value. Parentheses are escaped too: the router reads
 * a bare one as outlet syntax.
 */
export function facetLink(slug: Facet['slug'], value: string): string {
  const encoded = encodeURIComponent(value)
    .replace(/\(/g, '%28')
    .replace(/\)/g, '%29');
  return `/library/${slug}/${encoded}`;
}
