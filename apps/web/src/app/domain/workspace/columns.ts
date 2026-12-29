import type { GridColumnState } from '@rn-forge/ng/data';
import type { SortOrder } from './sort-menu';

/** How a column renders its field's value. */
export type CellKind =
  | 'text'
  | 'title'
  | 'number'
  | 'duration'
  | 'list'
  | 'bitrate'
  | 'path'
  | 'artwork'
  | 'check'
  | 'findings';

/** One column of a set; `id` is the field key in `MediaRow.values` and the sort key. */
export interface WorkspaceColumn {
  id: string;
  header: string;
  cell: CellKind;
  width: string;
  sortable: boolean;
  align: 'start' | 'end';
  /** Whether the column shows when nothing is remembered. */
  visible: boolean;
  /** Whether the column manager can hide the column. */
  hideable: boolean;
}

/** The column sets this story defines; the others arrive with their screens. */
export type ColumnSetName =
  'library' | 'inbox' | 'album' | 'errors' | 'playlist';

const col = (
  id: string,
  header: string,
  cell: CellKind,
  width: string,
  sortable: boolean,
  align: 'start' | 'end',
  visible = true,
): WorkspaceColumn => ({
  id,
  header,
  cell,
  width,
  sortable,
  align,
  visible,
  hideable: true,
});

const text = (
  id: string,
  header: string,
  width: string,
  visible = true,
): WorkspaceColumn => col(id, header, 'text', width, true, 'start', visible);

const title = (width: string): WorkspaceColumn =>
  col('title', 'Title', 'title', width, true, 'start');

const fixed = (column: WorkspaceColumn): WorkspaceColumn => ({
  ...column,
  hideable: false,
});

/** The columns of each named set, in display order. */
export const COLUMN_SETS: Readonly<
  Record<ColumnSetName, readonly WorkspaceColumn[]>
> = {
  library: [
    fixed(title('5fr')),
    text('album', 'Album', '2fr'),
    col('year', 'Year', 'number', '64px', true, 'end'),
    col('genres', 'Genre', 'list', '2fr', false, 'start'),
    col('bitrate', 'Bitrate', 'bitrate', '96px', true, 'end', false),
    col('length', 'Length', 'duration', '72px', true, 'end'),
    text('artist', 'Artist', '1fr', false),
    text('format', 'Format', '80px', false),
    text('albumartist', 'Album artist', '1fr', false),
    col('composers', 'Composers', 'list', '1fr', false, 'start', false),
    col('track', '#', 'number', '56px', true, 'end', false),
    col('disc', 'Disc', 'number', '56px', true, 'end', false),
    col('labels', 'Labels', 'list', '1fr', false, 'start', false),
    text('language', 'Language', '96px', false),
    col('path', 'Path', 'path', '2fr', true, 'start', false),
  ],
  inbox: [
    fixed(col('artwork', 'Artwork', 'artwork', '40px', false, 'start')),
    fixed(title('2fr')),
    text('album', 'Album', '1fr'),
    col('check', 'Tags', 'check', '220px', false, 'start'),
    col('length', 'Length', 'duration', '72px', true, 'end'),
    text('name', 'File name', '1fr', false),
    text('format', 'Format', '80px', false),
    col('path', 'Path', 'path', '2fr', true, 'start', false),
    text('source', 'Source', '1fr', false),
    text('jobId', 'Job', '1fr', false),
  ],
  album: [
    col('track', '#', 'number', '56px', true, 'end'),
    col('disc', 'Disc', 'number', '56px', true, 'end'),
    fixed(title('2fr')),
    text('artist', 'Artist', '1fr', false),
    col('length', 'Length', 'duration', '72px', true, 'end'),
  ],
  errors: [
    fixed(title('2fr')),
    text('album', 'Album', '1fr'),
    text('format', 'Format', '80px'),
    col('path', 'Path', 'path', '2fr', true, 'start'),
    fixed(col('findings', 'Failures', 'findings', '2fr', false, 'start')),
  ],
  playlist: [
    col('position', '#', 'number', '56px', false, 'end'),
    fixed(title('2fr')),
    text('album', 'Album', '1fr'),
    text('artist', 'Artist', '1fr', false),
    col('length', 'Length', 'duration', '72px', true, 'end'),
    col('path', 'Path', 'path', '2fr', true, 'start', false),
  ],
};

const order = (label: string, term: string | null = null): SortOrder => ({
  label,
  term,
});

const BY_DEFAULT = order('Default order');
const BY_TITLE = order('Title', 'title+');
const BY_ARTIST = order('Artist', 'artist+');
const BY_ALBUM = order('Album', 'album+');
const BY_LONGEST = order('Longest first', 'length-');

const LIBRARY_ORDERS: readonly SortOrder[] = [
  BY_DEFAULT,
  BY_TITLE,
  BY_ARTIST,
  BY_ALBUM,
  order('Newest first', 'year-'),
  order('Oldest first', 'year+'),
  BY_LONGEST,
];

/** The orders a phone's sort menu offers for each set. */
export const SORT_ORDERS: Readonly<
  Record<ColumnSetName, readonly SortOrder[]>
> = {
  library: LIBRARY_ORDERS,
  errors: LIBRARY_ORDERS,
  album: [BY_DEFAULT, BY_TITLE, BY_ARTIST, BY_LONGEST],
  inbox: [BY_DEFAULT, BY_TITLE, BY_ALBUM, BY_LONGEST],
  playlist: [
    order('Playlist order'),
    BY_TITLE,
    BY_ARTIST,
    BY_ALBUM,
    BY_LONGEST,
  ],
};

/** The column state of `set` with nothing remembered: the catalogue's visibility and widths. */
export function defaultColumnState(set: ColumnSetName): GridColumnState[] {
  return COLUMN_SETS[set].map(({ id, visible, width }) => ({
    id,
    visible,
    width,
  }));
}
