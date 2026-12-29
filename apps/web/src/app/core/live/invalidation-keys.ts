import type { JobType } from '../../api/client';

/** The resource kinds a screen refetches on. */
export type ApolloKey =
  'tracks' | 'albums' | 'facets' | 'inbox' | 'playlists' | 'audit' | 'errors';

/** What each job type invalidates when it ends. The one table. */
export const JOB_INVALIDATES = {
  scan: ['tracks', 'albums', 'facets', 'errors'],
  relocate: ['tracks', 'albums', 'facets', 'audit'],
  bulk_edit: ['tracks', 'albums', 'facets', 'audit', 'errors'],
  download: ['inbox'],
  replace: ['tracks', 'albums', 'inbox', 'audit', 'errors'],
  apple_sync: ['playlists'],
  intake: ['inbox', 'tracks', 'albums', 'facets', 'audit'],
  artwork: ['tracks', 'albums', 'audit', 'errors'],
  check: ['errors', 'tracks', 'albums'],
  apple_stats: ['tracks'],
  trim: ['tracks', 'albums', 'inbox', 'audit', 'errors'],
  undo: ['tracks', 'albums', 'facets', 'inbox', 'playlists', 'audit', 'errors'],
  inbox_promote: ['tracks', 'albums', 'facets', 'inbox', 'audit', 'errors'],
} as const satisfies Record<JobType, readonly ApolloKey[]>;
