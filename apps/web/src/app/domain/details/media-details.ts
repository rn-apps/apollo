import { inject, Provider } from '@angular/core';
import { map } from 'rxjs';
import { duration, quality } from '../../core/format';
import { displayTitle } from '../media/display-title';
import { MEDIA_ADAPTERS, MediaItem, MediaTarget } from '../media/media';
import { albumSource } from './album-details';
import { artistSource } from './artist-details';
import { Details, DETAILS_SOURCES, DetailsSource, fact } from './details';
import { facetSource } from './facet-details';
import { playlistSource } from './playlist-details';

/** The details of a library track or a staged inbox file. */
export function mediaDetails(item: MediaItem): Details {
  return {
    title: displayTitle(item.title, item.path),
    artworkUrl: item.artworkUrl,
    facts: [
      fact('artist', 'Artist', item.artist),
      fact('album', 'Album', item.tags['album']),
      fact('format', 'Format', item.quality.format),
      fact('duration', 'Length', duration(item.duration)),
      fact('quality', 'Quality', quality({ ...item.quality, format: null })),
      fact('path', 'Path', item.path),
      ...(item.origin?.source
        ? [fact('source', 'Source', item.origin.source)]
        : []),
      ...(item.origin?.jobId ? [fact('job', 'Job', item.origin.jobId)] : []),
    ],
    check: item.check,
    actions: item.audioUrl === null ? ['edit'] : ['play', 'edit'],
  };
}

/**
 * Details for albums, artists, playlists and facet values, and for tracks and inbox files where
 * MEDIA_ADAPTERS is provided to load them.
 */
export function provideMediaDetails(): Provider {
  return {
    provide: DETAILS_SOURCES,
    useFactory: () => {
      const adapters = inject(MEDIA_ADAPTERS, { optional: true });
      const artist = artistSource();
      const playlist = playlistSource();
      if (!adapters) {
        return {
          album: albumSource,
          artist,
          playlist,
          facet: facetSource,
        };
      }
      const source: DetailsSource = {
        load: (target) => {
          const media = target as MediaTarget;
          return adapters[media.kind].load(media).pipe(map(mediaDetails));
        },
      };
      return {
        track: source,
        inbox: source,
        album: albumSource,
        artist,
        playlist,
        facet: facetSource,
      };
    },
  };
}
