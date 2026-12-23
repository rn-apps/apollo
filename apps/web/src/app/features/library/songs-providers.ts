import { EnvironmentProviders, inject, Provider } from '@angular/core';
import { MEDIA_ADAPTERS } from '../../domain/media/media';
import { TrackMediaAdapter } from '../../domain/media/track-adapter';
import { provideMediaEditor } from '../../domain/media-editor/media-editor';

/** The Songs route's providers: the media editor over the track adapter. */
export function songsProviders(): (Provider | EnvironmentProviders)[] {
  return [
    TrackMediaAdapter,
    provideMediaEditor(),
    {
      provide: MEDIA_ADAPTERS,
      useFactory: () => {
        const track = inject(TrackMediaAdapter);
        return { track, inbox: track };
      },
    },
  ];
}
