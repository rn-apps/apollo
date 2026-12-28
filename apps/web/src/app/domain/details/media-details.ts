import { inject, Provider } from '@angular/core';
import { map } from 'rxjs';
import { duration, MISSING, quality } from '../../core/format';
import { displayTitle } from '../media/display-title';
import { MEDIA_ADAPTERS, MediaItem, MediaTarget } from '../media/media';
import { Details, DETAILS_SOURCES, DetailsSource, Fact } from './details';
import { facetSource } from './facet-details';

function fact(key: string, label: string, value: unknown): Fact {
  const text = String(value ?? '');
  return { key, label, value: text.trim() ? text : MISSING };
}

/** The details of a library track or a staged inbox file. */
export function mediaDetails(item: MediaItem): Details {
  return {
    title: displayTitle(item.title, item.path),
    artworkUrl: item.artworkUrl,
    facts: [
      fact('artist', 'Artist', item.artist),
      fact('album', 'Album', item.tags['album']),
      fact('format', 'Format', item.quality.format),
      fact('duration', 'Duration', duration(item.duration)),
      fact('quality', 'Quality', quality({ ...item.quality, format: null })),
      fact('path', 'Path', item.path),
    ],
    check: item.check,
    actions: item.audioUrl === null ? ['edit'] : ['play', 'edit'],
  };
}

/**
 * Details for facet values, and for tracks and inbox files where
 * MEDIA_ADAPTERS is provided to load them.
 */
export function provideMediaDetails(): Provider {
  return {
    provide: DETAILS_SOURCES,
    useFactory: () => {
      const adapters = inject(MEDIA_ADAPTERS, { optional: true });
      if (!adapters) return { facet: facetSource };
      const source: DetailsSource = {
        load: (target) => {
          const media = target as MediaTarget;
          return adapters[media.kind].load(media).pipe(map(mediaDetails));
        },
      };
      return { track: source, inbox: source, facet: facetSource };
    },
  };
}
