import { MediaTarget, PlanItem, TagValue } from '../media/media';

/** One field an item's plan changes. */
export interface FieldChange {
  field: string;
  before: TagValue;
  after: TagValue;
}

/** The fields whose value differs between `before` and `after`, sorted by name. */
export function changedFields(item: PlanItem): FieldChange[] {
  const fields = new Set([
    ...Object.keys(item.before),
    ...Object.keys(item.after),
  ]);
  return Array.from(fields)
    .sort((a, b) => a.localeCompare(b))
    .map((field) => ({
      field,
      before: item.before[field] ?? null,
      after: item.after[field] ?? null,
    }))
    .filter((c) => JSON.stringify(c.before) !== JSON.stringify(c.after));
}

/** The display text of a value: lists joined with ", ", null as "—". */
export function formatValue(value: TagValue): string {
  if (value === null) return '—';
  return Array.isArray(value) ? value.join(', ') : String(value);
}

/** "Track 12" for a track, the path for an inbox file. */
export function targetLabel(target: MediaTarget): string {
  return target.kind === 'track' ? `Track ${target.id}` : target.path;
}
