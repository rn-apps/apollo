import type { JobOut } from '../../api/client';
import { grouped, MISSING } from '../../core/format';

/** One key of a job's result: `text` for a simple value, `json` for a nested one. */
export interface ResultRow {
  key: string;
  label: string;
  text: string | null;
  json: string | null;
}

const NUMBER = new Intl.NumberFormat('en-US', { maximumFractionDigits: 20 });

function label(key: string): string {
  const words = key
    .split(/_|(?<=[a-z0-9])(?=[A-Z])|(?<=[A-Z])(?=[A-Z][a-z])/)
    .join(' ')
    .toLowerCase();
  return words.charAt(0).toUpperCase() + words.slice(1);
}

function text(key: string, value: unknown): string {
  if (value === null) return MISSING;
  if (typeof value === 'boolean') return value ? 'Yes' : 'No';
  // An id is a name, not a quantity: no thousands separator.
  if (typeof value === 'number' && !/id$/i.test(key)) {
    return NUMBER.format(value);
  }
  return String(value);
}

/** A result's keys as rows, in the API's order. */
export function resultRows(result: Record<string, unknown>): ResultRow[] {
  return Object.entries(result).map(([key, value]) => {
    const nested = value !== null && typeof value === 'object';
    return {
      key,
      label: label(key),
      text: nested ? null : text(key, value),
      json: nested ? JSON.stringify(value, null, 2) : null,
    };
  });
}

/** A job's result in a line: its counts, or its error when it failed. */
export function outcome(
  job: Pick<JobOut, 'state' | 'error' | 'result'>,
): string {
  if (job.state === 'failed') return job.error ?? MISSING;
  if (job.state !== 'succeeded') return MISSING;
  const counts: string[] = [];
  for (const [key, value] of Object.entries(job.result ?? {})) {
    const n = Array.isArray(value) ? value.length : value;
    if (typeof n !== 'number' || (key === 'failed' && n === 0)) continue;
    counts.push(`${grouped(n)} ${label(key).toLowerCase()}`);
  }
  return counts.join(', ') || MISSING;
}
