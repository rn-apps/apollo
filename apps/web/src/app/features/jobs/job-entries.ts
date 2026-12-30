/** One entry of a download job's result. */
export interface JobEntry {
  url: string;
  title: string;
  state: 'succeeded' | 'failed';
  path: string | null;
  error: string | null;
}

/** A download result's entries; empty for any other job or shape. */
export function jobEntries(
  type: string,
  result: Record<string, unknown> | null,
): JobEntry[] {
  const entries = result?.['entries'];
  const isEntry = (e: unknown) =>
    typeof e === 'object' && e !== null && 'url' in e && 'state' in e;
  return type === 'download' && Array.isArray(entries) && entries.every(isEntry)
    ? (entries as JobEntry[])
    : [];
}
