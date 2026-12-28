import { EnvironmentProviders, inject, Provider } from '@angular/core';
import { BULK_ADAPTERS } from '../bulk-edit/bulk';
import { BulkEdit } from '../bulk-edit/bulk-edit';
import { TrackBulkAdapter } from '../bulk-edit/track-bulk-adapter';
import { provideMediaDetails } from '../details/media-details';
import { MEDIA_ADAPTERS } from '../media/media';
import { TrackMediaAdapter } from '../media/track-adapter';
import { ALBUM_ADAPTER, ApiAlbumAdapter } from './album-adapter';
import { provideMediaEditor } from './media-editor';

/** A track route's providers: the media editor, details and bulk edit over the track adapters. */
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
    provideMediaDetails(),
    TrackBulkAdapter,
    ApiAlbumAdapter,
    { provide: ALBUM_ADAPTER, useExisting: ApiAlbumAdapter },
    BulkEdit,
    {
      provide: BULK_ADAPTERS,
      useFactory: () => {
        const track = inject(TrackBulkAdapter);
        return { track, inbox: track };
      },
    },
  ];
}
