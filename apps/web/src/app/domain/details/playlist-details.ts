import { inject } from '@angular/core';
import { defer, from, map } from 'rxjs';
import type { PlaylistDetailOut } from '../../api/client';
import { grouped } from '../../core/format';
import { PlaylistsApi } from '../playlists/playlists-api';
import { Details, DetailsSource, fact, ItemTarget } from './details';

/** The details of one playlist. */
export function playlistDetails(playlist: PlaylistDetailOut): Details {
  const { query, exportPath, fromApple, appleImportedAt } = playlist;
  return {
    title: playlist.name,
    subtitle: playlist.kind === 'smart' ? 'Smart playlist' : 'Manual playlist',
    facts: [
      fact('tracks', 'Tracks', grouped(playlist.trackCount)),
      ...(query ? [fact('query', 'Query', query)] : []),
      ...(exportPath ? [fact('export', 'Exported to', exportPath)] : []),
      ...(fromApple
        ? [
            fact(
              'imported',
              'Imported from Music.app',
              appleImportedAt?.slice(0, 10),
            ),
          ]
        : []),
    ],
    actions: ['open', 'edit'],
  };
}

/** Loads a `playlist` target. */
export function playlistSource(): DetailsSource {
  const api = inject(PlaylistsApi);
  return {
    load: (target) => {
      const { id } = target as Extract<ItemTarget, { kind: 'playlist' }>;
      return defer(() => from(api.get(id))).pipe(map(playlistDetails));
    },
  };
}
