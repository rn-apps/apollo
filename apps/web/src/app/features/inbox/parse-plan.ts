import type { AcceptItemIn, ProposalOut } from '../../api/client';
import type { TagValue } from '../../domain/media/media';

/** How one proposed value's tick is named. */
export const tickKey = (target: string, field: string): string =>
  `${target}\u0000${field}`;

/** Every high-confidence value; a low-confidence one starts unticked. */
export function defaultTicks(items: ProposalOut[]): Set<string> {
  return new Set(
    items.flatMap((item) =>
      item.fields
        .filter((f) => f.confidence === 'high')
        .map((f) => tickKey(item.target, f.field)),
    ),
  );
}

/** The ticked values of each target that has any. */
export function changesOf(
  items: ProposalOut[],
  ticks: ReadonlySet<string>,
): AcceptItemIn[] {
  return items.flatMap((item) => {
    const changes: Record<string, TagValue> = Object.fromEntries(
      item.fields
        .filter((f) => ticks.has(tickKey(item.target, f.field)))
        .map((f) => [f.field, f.proposed]),
    );
    return Object.keys(changes).length > 0
      ? [{ target: item.target, changes }]
      : [];
  });
}
