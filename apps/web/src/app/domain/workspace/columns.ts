/** How a column renders its field's value. */
export type CellKind = 'text' | 'number' | 'duration' | 'list';

/** One column of a set; `id` is the field key in `MediaRow.values` and the sort key. */
export interface WorkspaceColumn {
  id: string;
  header: string;
  cell: CellKind;
  width: string;
  sortable: boolean;
  align: 'start' | 'end';
}

/** The column sets this story defines; the others arrive with their screens. */
export type ColumnSetName = 'library' | 'inbox';

const text = (id: string, header: string, width: string): WorkspaceColumn => ({
  id,
  header,
  cell: 'text',
  width,
  sortable: true,
  align: 'start',
});

/** The columns of each named set, in display order. */
export const COLUMN_SETS: Readonly<
  Record<ColumnSetName, readonly WorkspaceColumn[]>
> = {
  library: [
    text('title', 'Title', '2fr'),
    text('artist', 'Artist', '1fr'),
    text('album', 'Album', '1fr'),
    {
      id: 'year',
      header: 'Year',
      cell: 'number',
      width: '72px',
      sortable: true,
      align: 'end',
    },
    {
      id: 'length',
      header: 'Time',
      cell: 'duration',
      width: '72px',
      sortable: true,
      align: 'end',
    },
    {
      id: 'genres',
      header: 'Genres',
      cell: 'list',
      width: '1fr',
      sortable: false,
      align: 'start',
    },
  ],
  inbox: [
    text('path', 'Path', '2fr'),
    text('title', 'Title', '1fr'),
    text('artist', 'Artist', '1fr'),
    text('album', 'Album', '1fr'),
    text('format', 'Format', '80px'),
  ],
};
