import {
  computed,
  inject,
  Injectable,
  InjectionToken,
  Signal,
} from '@angular/core';
import { defer, from, map, Observable, throwError } from 'rxjs';
import {
  albumArtworkPut,
  albumsGet,
  albumTracksList,
  type AlbumTracksListResponse,
  type JobSubmitted,
  type PlanOut,
  type TrackOut,
} from '../../api/client';
import { LiveState } from '../../core/live/live-state';
import { BulkAdapter } from '../bulk-edit/bulk';
import { TrackBulkAdapter } from '../bulk-edit/track-bulk-adapter';
import { trackArtworkUrl } from '../media/artwork';
import { artworkUrlCapability, mediaCapabilities } from '../media/capabilities';
import {
  ApplyResult,
  ArtworkAdapter,
  ArtworkSource,
  Capabilities,
  Capability,
  MediaTarget,
  Plan,
} from '../media/media';
import { toPlan } from '../media/plan';

/** One album as the editor shows it. */
export interface AlbumItem {
  target: { kind: 'album'; id: string };
  title: string;
  /** '' without an album artist. */
  artist: string;
  /** The first track's. */
  artworkUrl: string | null;
  /** All of them, in the API's order. */
  tracks: readonly MediaTarget[];
  /** Null when the album has no folder in the library. */
  annotationKey: string | null;
  albumartist: string;
  album: string;
}

/** Everything the editor does to an album goes through its adapter. */
export interface AlbumAdapter extends ArtworkAdapter<{
  kind: 'album';
  id: string;
}> {
  load(id: string): Observable<AlbumItem>;
  readonly capabilities: Signal<Capabilities>;
  readonly bulk: BulkAdapter;
}

export const ALBUM_ADAPTER = new InjectionToken<AlbumAdapter>('ALBUM_ADAPTER');

/** The fields an album's tracks share. */
export const ALBUM_FIELDS: readonly string[] = [
  'album',
  'albumartist',
  'year',
  'disctotal',
  'genres',
  'comp',
  'labels',
];

const PAGE_SIZE = 500;

/** Loads library albums; their tracks' tags are saved through the bulk-edit route. */
@Injectable()
export class ApiAlbumAdapter implements AlbumAdapter {
  private readonly live = inject(LiveState);
  readonly bulk: BulkAdapter = inject(TrackBulkAdapter);
  readonly capabilities: Signal<Capabilities> = computed(() => ({
    ...mediaCapabilities(this.live.status()),
    clean: {
      available: false,
      reason: 'Tags are cleaned one track at a time',
    },
  }));

  readonly artworkFromUrl: Signal<Capability> = computed(() =>
    artworkUrlCapability(this.live.status()),
  );

  setArtwork(
    t: { kind: 'album'; id: string },
    s: ArtworkSource,
    dryRun: true,
  ): Observable<Plan>;
  setArtwork(
    t: { kind: 'album'; id: string },
    s: ArtworkSource,
    dryRun: false,
    token: string,
  ): Observable<ApplyResult>;
  setArtwork(
    target: { kind: 'album'; id: string },
    source: ArtworkSource,
    dryRun: boolean,
    token?: string,
  ): Observable<Plan | ApplyResult> {
    return defer(() => {
      if (source === null) {
        return throwError(() => new Error('An album has no Remove'));
      }
      return from(
        albumArtworkPut({
          path: { album_id: target.id },
          body: dryRun
            ? { ...source, dryRun }
            : { ...source, dryRun, planToken: token },
          throwOnError: true,
        }),
      ).pipe(
        map(({ data }) =>
          dryRun
            ? toPlan(data as PlanOut)
            : { jobId: (data as JobSubmitted).jobId },
        ),
      );
    });
  }

  load(id: string): Observable<AlbumItem> {
    return defer(() => from(this.fetch(id)));
  }

  private async fetch(id: string): Promise<AlbumItem> {
    const [{ data }, tracks] = await Promise.all([
      albumsGet({ path: { album_id: id }, throwOnError: true }),
      this.tracks(id),
    ]);
    const first = tracks.length > 0 ? tracks[0] : null;
    return {
      target: { kind: 'album', id },
      title: data.album,
      artist: data.albumartist ?? '',
      artworkUrl: first
        ? trackArtworkUrl(first.id, first.hasArtwork ?? undefined)
        : null,
      tracks: tracks.map((t) => ({ kind: 'track', id: t.id })),
      annotationKey: data.annotationKey ?? null,
      albumartist: data.albumartist ?? '',
      album: data.album,
    };
  }

  private async tracks(albumId: string): Promise<TrackOut[]> {
    const tracks: TrackOut[] = [];
    let pageToken: string | null = null;
    do {
      const res: { data: AlbumTracksListResponse } = await albumTracksList({
        path: { album_id: albumId },
        query: { pageToken, pageSize: PAGE_SIZE },
        throwOnError: true,
      });
      tracks.push(...res.data.items);
      pageToken = res.data.nextPageToken ?? null;
    } while (pageToken !== null);
    return tracks;
  }
}
