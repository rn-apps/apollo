const LABELS: Record<string, string> = {
  tag_write: 'Tags',
  file_move: 'Move',
  file_replace: 'File replaced',
  item_add: 'Added',
  item_remove: 'Removed',
  inbox_promote: 'Promoted',
  export: 'Export',
  playlist_write: 'Playlist',
  annotation_write: 'Annotation',
  prune: 'Pruned history',
  empty_trash: 'Emptied trash',
};

/** The display name of an audit operation; an unknown one shows as itself. */
export function opLabel(op: string): string {
  return LABELS[op] ?? op;
}

/** "Tags 3, Move 1" */
export function opsSummary(ops: Record<string, number>): string {
  return Object.entries(ops)
    .map(([op, count]) => `${opLabel(op)} ${count}`)
    .join(', ');
}
