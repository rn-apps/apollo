import type { PlanOut } from '../../api/client';
import { MediaTarget, Plan } from './media';

const track = (id: number): MediaTarget => ({ kind: 'track', id });

/** Maps the API's plan, shared by every mutation route, to the editor's. */
export function toPlan(out: PlanOut): Plan {
  return {
    token: out.planToken,
    items: out.items.map((item) => ({
      target: track(item.id),
      before: item.before,
      after: item.after,
      relocation: item.relocation ?? null,
    })),
    refusals: out.refusals.map((refusal) => ({
      target: track(refusal.id),
      code: refusal.code,
      message: refusal.message,
    })),
  };
}
