import type { InboxPlanOut, PlanOut } from '../../api/client';
import { MediaTarget, Plan } from './media';

const track = (id: number): MediaTarget => ({ kind: 'track', id });

const staged = (path: string): MediaTarget => ({ kind: 'inbox', path });

/**
 * Maps the API's plan, shared by every mutation route, to the editor's. The
 * id 0 is a staged file; a refusal of one carries no path.
 */
export function toPlan(out: PlanOut): Plan {
  return {
    token: out.planToken,
    items: out.items.map((item) => ({
      target: item.id === 0 ? staged(item.path) : track(item.id),
      before: item.before,
      after: item.after,
      relocation: item.relocation ?? null,
    })),
    refusals: out.refusals.map((refusal) => ({
      target: refusal.id === 0 ? staged('Staged file') : track(refusal.id),
      code: refusal.code,
      message: refusal.message,
    })),
  };
}

/** Maps the API's plan over staged files; nothing there is relocated. */
export function toInboxPlan(out: InboxPlanOut): Plan {
  return {
    token: out.planToken,
    items: out.items.map((item) => ({
      target: staged(item.path),
      before: item.before,
      after: item.after,
    })),
    refusals: out.refusals.map((refusal) => ({
      target: staged(refusal.target.replace(/^inbox:/, '')),
      code: refusal.code,
      message: refusal.message,
    })),
    affected: out.affected,
    truncated: out.truncated,
  };
}
