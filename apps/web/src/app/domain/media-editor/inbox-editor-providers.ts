import { EnvironmentProviders, inject, Provider } from '@angular/core';
import { BulkEdit } from '../bulk-edit/bulk-edit';
import { provideMediaDetails } from '../details/media-details';
import { InboxMediaAdapter } from '../media/inbox-adapter';
import { MEDIA_ADAPTERS } from '../media/media';
import { TrackMediaAdapter } from '../media/track-adapter';
import { provideMediaEditor } from './media-editor';

/** The inbox route's providers: the media editor and details over the inbox adapter. */
export function inboxEditorProviders(): (Provider | EnvironmentProviders)[] {
  return [
    TrackMediaAdapter,
    InboxMediaAdapter,
    provideMediaEditor(),
    {
      provide: MEDIA_ADAPTERS,
      useFactory: () => ({
        track: inject(TrackMediaAdapter),
        inbox: inject(InboxMediaAdapter),
      }),
    },
    provideMediaDetails(),
    BulkEdit,
  ];
}
