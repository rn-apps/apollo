/** The query's field filters, a second view of the list's query `q`. */

export const FILTER_FIELDS = [
  'title',
  'artist',
  'album',
  'albumartist',
  'genres',
  'year',
] as const;
export type FilterField = (typeof FILTER_FIELDS)[number];
export type Filters = Partial<Record<string, string>>;
/** How a list reads its `q`: as a beets query, or as words and `field:value`. */
export type QuerySyntax = 'beets' | 'plain';

export const FILTER_LABELS: Record<FilterField, string> = {
  title: 'Title',
  artist: 'Artist',
  album: 'Album',
  albumartist: 'Album artist',
  genres: 'Genre',
  year: 'Year',
};

/** One field of a list's box, form and chips. */
export interface FieldDef {
  key: string;
  label: string;
  kind: 'text' | 'select' | 'dates';
  /** A select's choices. */
  options?: readonly string[];
  chip(value: string): string;
}
export type FieldSet = readonly FieldDef[];

export const LIBRARY_FIELDS: FieldSet = FILTER_FIELDS.map((key) => ({
  key,
  label: FILTER_LABELS[key],
  kind: 'text',
  chip: (value) =>
    `${FILTER_LABELS[key]} ${key === 'year' ? 'is' : 'contains'} ${value}`,
}));

interface Token {
  /** As written in `q`. */
  raw: string;
  /** Unquoted, as beets sees it. */
  text: string;
}

/** Mirrors the server's `_TERM`, else any run of non-space. */
const PLAIN_TOKEN = new RegExp(
  `(?<!\\S)(?:${FILTER_FIELDS.join('|')}):` +
    `(?:'[^']*'|"(?:\\\\.|[^"\\\\])*")(?!\\S)|\\S+`,
  'g',
);
const QUOTED = new RegExp(
  `^(${FILTER_FIELDS.join('|')}):(?:'([^']*)'|"((?:\\\\.|[^"\\\\])*)")$`,
);

function splitPlain(q: string): Token[] {
  return Array.from(q.matchAll(PLAIN_TOKEN), ([raw]) => {
    const match = QUOTED.exec(raw);
    if (!match) return { raw, text: raw };
    const [, field, single, double] = match;
    const value = single ?? double.replace(/\\(["\\])/g, '$1');
    return { raw, text: `${field}:${value}` };
  });
}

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
function filterable(q: string, syntax: QuerySyntax): Token[] | null {
  if (syntax === 'plain') return splitPlain(q);
  const tokens = split(q);
  return tokens?.some((t) => t.text.endsWith(',')) ? null : tokens;
}

function parse(
  token: Token,
  fields: FieldSet,
): { field: string; value: string } | null {
  const keys = fields.map((f) => f.key).join('|');
  const match = new RegExp(`^(${keys}):(.+)$`, 's').exec(token.text);
  if (!match) return null;
  return { field: match[1], value: match[2].replace(/\\:/g, ':') };
}

/** The term for a value, or null when nothing is left to filter by. */
function term(field: string, value: string): string | null {
  const text = value.trim();
  let end = text.length;
  while (end > 0 && /[\s,]/.test(text[end - 1])) end--;
  const trimmed = text.slice(0, end);
  if (!trimmed) return null;
  const escaped = trimmed.replace(/\\:/g, '\\\\:');
  return escaped.includes("'")
    ? `${field}:"${escaped.replace(/["\\]/g, '\\$&')}"`
    : `${field}:'${escaped}'`;
}

/** The filters in `q`; null when `q` cannot take filters. */
export function readFilters(
  q: string,
  syntax: QuerySyntax = 'beets',
  fields: FieldSet = LIBRARY_FIELDS,
): Filters | null {
  const tokens = filterable(q, syntax);
  if (!tokens) return null;
  const filters: Filters = {};
  for (const token of tokens) {
    const filter = parse(token, fields);
    if (filter) filters[filter.field] ??= filter.value;
  }
  return filters;
}

/** `q` with exactly these filters; its other terms are kept as written. */
export function writeFilters(
  q: string,
  next: Filters,
  syntax: QuerySyntax = 'beets',
  fields: FieldSet = LIBRARY_FIELDS,
): string {
  const tokens = filterable(q, syntax);
  const current = readFilters(q, syntax, fields);
  if (!tokens || !current) return q;
  const written = new Set<string>();
  const parts = tokens.flatMap((token) => {
    const field = parse(token, fields)?.field;
    if (!field) return [token.raw];
    const value = next[field] ?? '';
    if (value === current[field]) return [token.raw];
    if (written.has(field)) return [];
    written.add(field);
    return term(field, value) ?? [];
  });
  for (const { key: field } of fields) {
    if (current[field] !== undefined) continue;
    const added = term(field, next[field] ?? '');
    if (added) parts.push(added);
  }
  return parts.join(' ');
}
