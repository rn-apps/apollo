import { SortState } from '@rn-forge/ng/data';

const TERM = /^([A-Za-z_][A-Za-z0-9_]*)([+-]?)$/;

/** Beets sort terms for a grid sort: `[{title asc}, {year desc}]` → `"title+ year-"`; `[]` → `""`. */
export function toBeetsSort(sorts: readonly SortState[]): string {
  return sorts
    .map((s) => `${s.key}${s.direction === 'desc' ? '-' : '+'}`)
    .join(' ');
}

/** The grid sort for beets sort terms; `null`, `""` and unparseable terms give `[]`. */
export function fromBeetsSort(text: string | null): SortState[] {
  const out: SortState[] = [];
  const seen = new Set<string>();
  for (const term of (text ?? '').split(/\s+/)) {
    const match = TERM.exec(term);
    if (!match || seen.has(match[1])) continue;
    seen.add(match[1]);
    out.push({ key: match[1], direction: match[2] === '-' ? 'desc' : 'asc' });
  }
  return out;
}
