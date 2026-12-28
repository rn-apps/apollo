import { EnvironmentProviders, inject, Provider } from '@angular/core';
import { BULK_ADAPTERS } from '../bulk-edit/bulk';
import { BulkEdit } from '../bulk-edit/bulk-edit';
import { InboxBulkAdapter } from '../bulk-edit/inbox-bulk-adapter';
import { provideMediaDetails } from '../details/media-details';
import { InboxMediaAdapter } from '../media/inbox-adapter';
import { MEDIA_ADAPTERS } from '../media/media';
import { TrackMediaAdapter } from '../media/track-adapter';
import { provideMediaEditor } from './media-editor';

/** The inbox route's providers: the media editor, details and bulk edit over the inbox adapters. */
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
    InboxBulkAdapter,
    BulkEdit,
    {
      provide: BULK_ADAPTERS,
      useFactory: () => {
        const inbox = inject(InboxBulkAdapter);
        return { track: inbox, inbox };
      },
    },
  ];
}
