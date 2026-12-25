import {
  ChangeDetectionStrategy,
  Component,
  computed,
  DestroyRef,
  effect,
  inject,
  signal,
  untracked,
} from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { hasProblemType, problemMessage } from '@rn-forge/ng/core';
import {
  RnfButton,
  RnfStateActions,
  RnfStateBlock,
  RnfStateHeading,
  RnfToasts,
} from '@rn-forge/ng-tailwind';
import { map } from 'rxjs';
import {
  albumsGet,
  albumTracksList,
  tracksGet,
  type AlbumOut,
  type AlbumTracksListResponse,
} from '../../api/client';
import { duration } from '../../core/format';
import { TERMINAL_STATES } from '../../core/live/frames';
import { LiveState } from '../../core/live/live-state';
import { BulkEdit } from '../../domain/bulk-edit/bulk-edit';
import { mediaCapabilities } from '../../domain/media/capabilities';
import { Workspace } from '../../domain/workspace/workspace';
import { PageHero } from '../../shell/page-hero';
import { albumTracksSource } from './album-tracks-source';

const count = (n: number, noun: string) => `${n} ${noun}${n === 1 ? '' : 's'}`;

/** The fields an album's tracks share. */
const ALBUM_FIELDS = [
  'album',
  'albumartist',
  'year',
  'disctotal',
  'genres',
  'comp',
  'labels',
];
const IDS_PAGE_SIZE = 500;

/** One album: its header, then its tracks in the workspace grid. */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    PageHero,
    RnfButton,
    RnfStateActions,
    RnfStateBlock,
    RnfStateHeading,
    RouterLink,
    Workspace,
  ],
  selector: 'app-album-page',
  host: { class: 'flex h-full min-h-0 flex-col' },
  template: `
    <app-page-hero
      [title]="album()?.album ?? 'Album'"
      [context]="{ albumTitle: album()?.album }">
      <div heroActions>
        @if (album()) {
          <button
            type="button"
            rnfButton
            [disabled]="editBlocked() !== null"
            [disabledReason]="editBlocked() ?? undefined"
            (click)="editBlocked() === null && edit()">
            Edit album
          </button>
        }
      </div>
    </app-page-hero>
    <div class="flex min-h-0 flex-1 flex-col px-4 py-4 md:px-8 md:py-5">
      @if (album(); as a) {
        <p data-testid="album-meta" class="pb-3 text-sm text-muted">
          {{ meta(a) }}
        </p>
        @for (n of [reloads()]; track n) {
          <app-workspace
            class="min-h-0 flex-1"
            [source]="source()!"
            columns="album"
            emptyText="No tracks match" />
        }
      }
      @if (error() !== null) {
        @if (notFound()) {
          <rnf-state-block>
            <h2 rnfStateHeading>This album no longer exists</h2>
            <div rnfStateActions>
              <a rnfButton routerLink="/albums">All albums</a>
            </div>
          </rnf-state-block>
        } @else {
          <rnf-state-block tone="danger" live="assertive">
            <h2 rnfStateHeading>Could not load</h2>
            <p data-testid="album-error">{{ message(error()) }}</p>
          </rnf-state-block>
        }
      }
    </div>
  `,
})
export class AlbumPage {
  private readonly bulkEdit = inject(BulkEdit);
  private readonly live = inject(LiveState);
  private readonly router = inject(Router);
  private readonly toasts = inject(RnfToasts);
  private readonly id = toSignal(
    inject(ActivatedRoute).paramMap.pipe(map((p) => p.get('id') ?? '')),
    { requireSync: true },
  );
  protected readonly album = signal<AlbumOut | null>(null);
  protected readonly error = signal<unknown>(null);
  protected readonly notFound = computed(() =>
    hasProblemType(this.error(), '/problems/not-found'),
  );
  protected readonly message = problemMessage;
  /** Goes up to rebuild the track list, which does not refetch on a new source. */
  protected readonly reloads = signal(0);
  private readonly collecting = signal(false);
  /** The queued edit whose end the page is waiting for. */
  private readonly job = signal<{ id: string; trackId: number } | null>(null);
  /** Goes up when the page moves to another album or is left. */
  private visit = 0;
  /** Why "Edit album" is disabled, or null when it is not. */
  protected readonly editBlocked = computed((): string | null => {
    const tags = mediaCapabilities(this.live.status()).tags;
    if (!tags.available) return tags.reason ?? '';
    return this.collecting() ? "Loading the album's tracks" : null;
  });
  protected readonly source = computed(() => {
    const album = this.album();
    return album === null ? null : albumTracksSource(album.id);
  });

  constructor() {
    inject(DestroyRef).onDestroy(() => this.visit++);
    effect(() => {
      const id = this.id();
      this.visit++;
      this.collecting.set(false);
      this.job.set(null);
      this.album.set(null);
      this.error.set(null);
      albumsGet({ path: { album_id: id }, throwOnError: true }).then(
        ({ data }) => {
          if (this.id() === id) this.album.set(data);
        },
        (error: unknown) => {
          if (this.id() === id) this.error.set(error);
        },
      );
    });
    effect(() => {
      const job = this.job();
      if (job === null) return;
      const state = this.live.lastFrames().get(job.id)?.state;
      if (state === undefined || !TERMINAL_STATES.has(state)) return;
      this.job.set(null);
      if (state === 'succeeded') {
        untracked(() => void this.reload(job.trackId));
      }
    });
  }

  protected async edit(): Promise<void> {
    const id = this.id();
    const visit = this.visit;
    this.collecting.set(true);
    let ids: number[];
    try {
      ids = await this.trackIds(id);
    } catch (error) {
      if (visit !== this.visit) return;
      this.collecting.set(false);
      this.toasts.show({ message: problemMessage(error), tone: 'danger' });
      return;
    }
    if (visit !== this.visit) return;
    this.collecting.set(false);
    const result = await this.bulkEdit.open(
      ids.map((trackId) => ({ kind: 'track' as const, id: trackId })),
      { fields: ALBUM_FIELDS },
    );
    if (visit !== this.visit || result === null || !('jobId' in result)) return;
    this.job.set({ id: result.jobId, trackId: ids[0] });
  }

  private async trackIds(albumId: string): Promise<number[]> {
    const ids: number[] = [];
    let pageToken: string | null = null;
    do {
      const res: { data: AlbumTracksListResponse } = await albumTracksList({
        path: { album_id: albumId },
        query: { pageToken, pageSize: IDS_PAGE_SIZE },
        throwOnError: true,
      });
      ids.push(...res.data.items.map((t) => t.id));
      pageToken = res.data.nextPageToken ?? null;
    } while (pageToken !== null);
    return ids;
  }

  /** Asks for the album again; a rename gives it a new id, so then its new name is searched. */
  private async reload(trackId: number): Promise<void> {
    const id = this.id();
    const visit = this.visit;
    try {
      const { data } = await albumsGet({
        path: { album_id: id },
        throwOnError: true,
      });
      if (visit !== this.visit) return;
      this.album.set(data);
      this.reloads.update((n) => n + 1);
    } catch (error) {
      if (visit !== this.visit) return;
      if (!hasProblemType(error, '/problems/not-found')) {
        this.album.set(null);
        this.error.set(error);
        return;
      }
      const q = await tracksGet({
        path: { track_id: trackId },
        throwOnError: true,
      }).then(
        ({ data }) => data.album || null,
        () => null,
      );
      if (visit !== this.visit) return;
      void this.router.navigate(['/albums'], { queryParams: { q } });
    }
  }

  protected meta(album: AlbumOut): string {
    return [
      album.albumartist,
      album.year,
      count(album.trackCount, 'track'),
      album.discCount > 1 ? count(album.discCount, 'disc') : null,
      duration(album.totalLength),
    ]
      .filter((part) => part !== null)
      .join(' · ');
  }
}
