/** `ids` with the one at `from` moved to index `to`. */
export function moveOne(
  ids: readonly number[],
  from: number,
  to: number,
): number[] {
  const next = [...ids];
  next.splice(to, 0, ...next.splice(from, 1));
  return next;
}

/** The selected ids first; both parts keep their order in `ids`. */
export function toTop(
  ids: readonly number[],
  selected: readonly number[],
): number[] {
  const set = new Set(selected);
  return [
    ...ids.filter((id) => set.has(id)),
    ...ids.filter((id) => !set.has(id)),
  ];
}

/** The selected ids last; both parts keep their order in `ids`. */
export function toBottom(
  ids: readonly number[],
  selected: readonly number[],
): number[] {
  const set = new Set(selected);
  return [
    ...ids.filter((id) => !set.has(id)),
    ...ids.filter((id) => set.has(id)),
  ];
}
