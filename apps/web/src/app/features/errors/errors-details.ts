import { inject, Provider } from '@angular/core';
import { forkJoin, map } from 'rxjs';
import { DETAILS_SOURCES, DetailsSource } from '../../domain/details/details';
import { mediaDetails } from '../../domain/details/media-details';
import { MediaTarget } from '../../domain/media/media';
import { TrackMediaAdapter } from '../../domain/media/track-adapter';

/** Track details with the cached check, which `load` alone does not read. */
export function provideCheckedDetails(): Provider {
  return {
    provide: DETAILS_SOURCES,
    useFactory: () => {
      const adapter = inject(TrackMediaAdapter);
      const track: DetailsSource = {
        load: (target) => {
          const media = target as MediaTarget;
          return forkJoin([adapter.load(media), adapter.check(media)]).pipe(
            map(([item, check]) => mediaDetails({ ...item, check })),
          );
        },
      };
      return { track };
    },
  };
}
