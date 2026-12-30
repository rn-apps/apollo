/** The pure playback queue: ordering rules only, no signals or audio. */

/** One entry of the playback queue. */
export interface PlayerItem {
  /** The encoded media target, such as `track:42`. */
  key: string;
  title: string;
  artist: string;
  src: string;
  artworkSrc: string | null;
}

/** Queue contents and the index currently playing. */
export interface QueueState {
  items: readonly PlayerItem[];
  index: number;
}

/**
 * How a play request combines with a queue that has contents: `now` replaces
 * it, `next` inserts after the current item, `append` adds at the end.
 */
export type PlayMode = 'now' | 'next' | 'append';

export const EMPTY_QUEUE: QueueState = { items: [], index: 0 };

/** The current item, or `null` when the queue is empty. */
export function current(state: QueueState): PlayerItem | null {
  return state.items[state.index] ?? null;
}

const clamp = (index: number, length: number): number =>
  Math.max(0, Math.min(length - 1, index));

/**
 * Applies a play request. `start` is the index within `items` to begin at when
 * they replace the queue; the earlier items stay reachable with `previous`.
 */
export function play(
  state: QueueState,
  items: readonly PlayerItem[],
  mode: PlayMode,
  start = 0,
): QueueState {
  if (!items.length) return state;
  if (mode === 'now' || !state.items.length) {
    return { items: [...items], index: clamp(start, items.length) };
  }
  const at = mode === 'next' ? state.index + 1 : state.items.length;
  return {
    items: [...state.items.slice(0, at), ...items, ...state.items.slice(at)],
    index: state.index,
  };
}

/** Advances one item, stopping at the end. */
export function next(state: QueueState): QueueState {
  if (state.index >= state.items.length - 1) return state;
  return { ...state, index: state.index + 1 };
}

/** Steps back one item, stopping at the start. */
export function previous(state: QueueState): QueueState {
  if (state.index <= 0) return state;
  return { ...state, index: state.index - 1 };
}

/** Moves to a position, clamped into range. */
export function jumpTo(state: QueueState, index: number): QueueState {
  if (!state.items.length) return state;
  return { ...state, index: clamp(index, state.items.length) };
}

/**
 * Drops one entry. The same item stays current when an earlier one goes; when
 * the current one goes the following item takes over, or the one before it.
 */
export function remove(state: QueueState, at: number): QueueState {
  if (at < 0 || at >= state.items.length) return state;
  const items = state.items.filter((_item, position) => position !== at);
  if (!items.length) return EMPTY_QUEUE;
  const index = at < state.index ? state.index - 1 : state.index;
  return { items, index: clamp(index, items.length) };
}
