/** The query's field filters, a second view of the beets query `q`. */

export const FILTER_FIELDS = [
  'title',
  'artist',
  'album',
  'albumartist',
  'genres',
  'year',
] as const;
export type FilterField = (typeof FILTER_FIELDS)[number];
export type Filters = Partial<Record<FilterField, string>>;

export const FILTER_LABELS: Record<FilterField, string> = {
  title: 'Title',
  artist: 'Artist',
  album: 'Album',
  albumartist: 'Album artist',
  genres: 'Genre',
  year: 'Year',
};

interface Token {
  /** As written in `q`. */
  raw: string;
  /** Unquoted, as beets sees it. */
  text: string;
}

const FILTER = new RegExp(`^(${FILTER_FIELDS.join('|')}):(.+)$`, 's');

/** Splits as Python's `shlex.split`; null on an open quote or trailing backslash. */
function split(q: string): Token[] | null {
  const tokens: Token[] = [];
  let start = -1;
  let text = '';
  let quote = '';
  for (let i = 0; i < q.length; i++) {
    const c = q[i];
    if (!quote && ' \t\r\n'.includes(c)) {
      if (start >= 0) tokens.push({ raw: q.slice(start, i), text });
      start = -1;
      text = '';
      continue;
    }
    if (start < 0) start = i;
    if (c === quote) {
      quote = '';
    } else if (!quote && (c === "'" || c === '"')) {
      quote = c;
    } else if (c === '\\' && quote !== "'") {
      const next = q[i + 1];
      if (next === undefined) return null;
      if (!quote || next === '"' || next === '\\') {
        text += next;
        i++;
      } else {
        text += c;
      }
    } else {
      text += c;
    }
  }
  if (quote) return null;
  if (start >= 0) tokens.push({ raw: q.slice(start), text });
  return tokens;
}

/** The tokens of a query that can take filters; a trailing comma is beets's OR. */
function filterable(q: string): Token[] | null {
  const tokens = split(q);
  return tokens?.some((t) => t.text.endsWith(',')) ? null : tokens;
}

function parse(token: Token): { field: FilterField; value: string } | null {
  const match = FILTER.exec(token.text);
  if (!match) return null;
  return {
    field: match[1] as FilterField,
    value: match[2].replace(/\\:/g, ':'),
  };
}

/** The term for a value, or null when nothing is left to filter by. */
function term(field: FilterField, value: string): string | null {
  const trimmed = value.trim().replace(/[\s,]+$/, '');
  if (!trimmed) return null;
  const escaped = trimmed.replace(/\\:/g, '\\\\:');
  return escaped.includes("'")
    ? `${field}:"${escaped.replace(/["\\]/g, '\\$&')}"`
    : `${field}:'${escaped}'`;
}

/** The filters in `q`; null when `q` cannot take filters. */
export function readFilters(q: string): Filters | null {
  const tokens = filterable(q);
  if (!tokens) return null;
  const filters: Filters = {};
  for (const token of tokens) {
    const filter = parse(token);
    if (filter) filters[filter.field] ??= filter.value;
  }
  return filters;
}

/** `q` with exactly these filters; its other terms are kept as written. */
export function writeFilters(q: string, next: Filters): string {
  const tokens = filterable(q);
  const current = readFilters(q);
  if (!tokens || !current) return q;
  const written = new Set<FilterField>();
  const parts = tokens.flatMap((token) => {
    const field = parse(token)?.field;
    if (!field) return [token.raw];
    const value = next[field] ?? '';
    if (value === current[field]) return [token.raw];
    if (written.has(field)) return [];
    written.add(field);
    return term(field, value) ?? [];
  });
  for (const field of FILTER_FIELDS) {
    if (current[field] !== undefined) continue;
    const added = term(field, next[field] ?? '');
    if (added) parts.push(added);
  }
  return parts.join(' ');
}
