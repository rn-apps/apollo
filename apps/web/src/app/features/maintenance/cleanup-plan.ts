import type { PlanOut } from '../../api/client';
import { Plan } from '../../domain/media/media';
import { toPlan } from '../../domain/media/plan';

/**
 * The plan of a prune or an empty-trash. `affected` stays unset: the dialog
 * would call batches "files". A refusal is a batch in History, not a file.
 */
export function toCleanupPlan(out: PlanOut): Plan {
  return {
    ...toPlan(out),
    truncated: out.truncated,
    refusals: out.refusals.map(({ code, message }) => ({
      target: { kind: 'inbox', path: 'History' },
      code,
      message,
    })),
  };
}

/** The dialog title, with the total when the list is cut. */
export function cleanupTitle(title: string, out: PlanOut): string {
  return out.truncated ? `${title} — ${out.affected} in total` : title;
}
