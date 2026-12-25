import { EnvironmentProviders, inject, Provider } from '@angular/core';
import { MEDIA_ADAPTERS } from '../media/media';
import { TrackMediaAdapter } from '../media/track-adapter';
import { provideMediaEditor } from './media-editor';

/** A track route's providers: the media editor over the track adapter. */
export function trackEditorProviders(): (Provider | EnvironmentProviders)[] {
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
