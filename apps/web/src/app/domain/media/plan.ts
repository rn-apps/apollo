import type { InboxPlanOut, PlanOut } from '../../api/client';
import { MediaTarget, Plan } from './media';

const track = (id: number): MediaTarget => ({ kind: 'track', id });

const staged = (path: string): MediaTarget => ({ kind: 'inbox', path });

/** Whether a plan item is an annotation: id 0, named by its label. */
const isAnnotation = (item: PlanOut['items'][number]): boolean =>
  item.id === 0 && /^(Artist|Album): /.test(item.path);

/** Whether a plan item is a playlist: id 0, named by its label. */
const isPlaylist = (item: PlanOut['items'][number]): boolean =>
  item.id === 0 && item.path.startsWith('Playlist: ');

/**
 * Maps the API's plan, shared by every mutation route, to the editor's. The
 * id 0 is a staged file, an annotation or a playlist; a refusal of one carries no path.
 */
export function toPlan(out: PlanOut): Plan {
  const annotations = out.items.length > 0 && out.items.every(isAnnotation);
  const playlists = out.items.length > 0 && out.items.every(isPlaylist);
  return {
    ...(annotations && { noun: 'annotation', affected: out.affected }),
    ...(playlists && { noun: 'playlist', affected: out.affected }),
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
