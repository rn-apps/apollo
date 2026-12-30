/** The API's feature words (`index/facets.py`, `_ARTIST_SPLIT`). */
const FEATURE = /(?<!\w)(?:feat\.|ft\.|featuring)(?!\w)/i;

export interface Artists {
  main: string[];
  featured: string[];
}

function names(part: string): string[] {
  return part
    .split(',')
    .map((name) => name.trim())
    .filter((name) => name !== '');
}

/** Names before the first feature word are main; every later name is featured. */
export function splitArtists(tag: string): Artists {
  const [main, ...rest] = tag.split(FEATURE);
  return { main: names(main), featured: rest.flatMap(names) };
}

export function joinArtists({ main, featured }: Artists): string {
  const parts = [main.join(', ')];
  if (featured.length) parts.push(`Feat. ${featured.join(', ')}`);
  return parts.filter((part) => part !== '').join(' ');
}
