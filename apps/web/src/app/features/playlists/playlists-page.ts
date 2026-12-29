import { DecimalPipe } from '@angular/common';
import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
} from '@angular/core';
import { takeUntilDestroyed, toObservable } from '@angular/core/rxjs-interop';
import { Router, RouterLink } from '@angular/router';
import { injectInvalidation, problemMessage } from '@rn-forge/ng/core';
import {
  createWindowedList,
  GridColumnState,
  GridLoadRequest,
} from '@rn-forge/ng/data';
import {
  RnfButton,
  RnfEmptyState,
  RnfGrid,
  RnfGridCell,
  RnfGridColumn,
  RnfGridEmpty,
  RnfGridError,
  RnfModals,
  RnfStateBlock,
  RnfStateHeading,
  RnfToasts,
} from '@rn-forge/ng-tailwind';
import { firstValueFrom, skip } from 'rxjs';
import { playlistsList, type PlaylistOut } from '../../api/client';
import { fromCursorPages, refillPages } from '../../core/cursor-source';
import { MISSING } from '../../core/format';
import type { ApolloKey } from '../../core/live/invalidation-keys';
import { Viewport } from '../../core/viewport';
import { ItemTarget } from '../../domain/details/details';
import { ListFrame } from '../../domain/details/list-frame';
import { DryRunFlow } from '../../domain/dry-run/dry-run-flow';
import {
  PlaylistDraft,
  PlaylistsApi,
} from '../../domain/playlists/playlists-api';
import {
  SmartPlaylistDialog,
  SmartPlaylistDraft,
} from '../../domain/playlists/smart-playlist-dialog';
import { PageHero } from '../../shell/page-hero';
import { NewPlaylistDialog } from './new-playlist-dialog';

/** Playlists requested per page. */
const PAGE_SIZE = 100;

/** Below 820 px only Name shows. */
const PHONE_COLUMNS: GridColumnState[] = [
  { id: 'name', visible: true, width: '1fr' },
  { id: 'kind', visible: false, width: '96px' },
  { id: 'tracks', visible: false, width: '96px' },
  { id: 'query', visible: false, width: '1fr' },
];

/** The playlists, by name, in the list frame. */
@Component({
  selector: 'app-playlists-page',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'flex h-full min-h-0 flex-col' },
  imports: [
    DecimalPipe,
    ListFrame,
    PageHero,
    RnfButton,
    RnfEmptyState,
    RnfGrid,
    RnfGridCell,
    RnfGridColumn,
    RnfGridEmpty,
    RnfGridError,
    RnfStateBlock,
    RnfStateHeading,
    RouterLink,
  ],
  template: `
    <app-page-hero title="Playlists">
      <span heroMeta>
        Manual snapshots and smart queries. Neither touches Music.app until you
        send it.
      </span>
      <div heroActions>
        <button type="button" rnfButton variant="primary" (click)="create()">
          New playlist
        </button>
        <button type="button" rnfButton (click)="createSmart()">
          New smart playlist
        </button>
      </div>
    </app-page-hero>
    <div class="flex min-h-0 flex-1 flex-col px-4 py-4 md:px-8 md:py-5">
      <app-list-frame
        #frame
        class="min-h-0 flex-1"
        [siblings]="siblings()"
        (opened)="open($event)">
        <rnf-grid
          class="min-h-0 min-w-0 flex-1"
          [list]="list"
          [columnState]="phone() ? phoneColumns : undefined"
          [resizable]="!phone()"
          [rowClick]="frame.rowClick()"
          (rowFocus)="frame.show(itemOf($event?.row))"
          (rowActivate)="frame.activate(itemOf($event.row))">
          <rnf-grid-column id="name" header="Name" width="1fr">
            <ng-template [rnfGridCell]="list" let-row>
              <div class="min-w-0 leading-tight">
                <a
                  class="block truncate font-semibold text-fg hover:underline focus-visible:underline"
                  [title]="row.name"
                  [routerLink]="['/playlists', row.id]"
                  (click)="$event.stopPropagation()"
                  >{{ row.name }}</a
                >
                @if (phone()) {
                  <div class="truncate text-xs text-muted">
                    {{ row.trackCount | number }}
                    {{ row.trackCount === 1 ? 'track' : 'tracks' }}
                  </div>
                }
              </div>
            </ng-template>
          </rnf-grid-column>
          <rnf-grid-column id="kind" header="Kind" width="96px">
            <ng-template [rnfGridCell]="list" let-row>
              {{ row.kind === 'smart' ? 'Smart' : 'Manual' }}
            </ng-template>
          </rnf-grid-column>
          <rnf-grid-column id="tracks" header="Tracks" width="96px" align="end">
            <ng-template [rnfGridCell]="list" let-row>
              {{ row.trackCount | number }}
            </ng-template>
          </rnf-grid-column>
          <rnf-grid-column id="query" header="Query" width="1fr">
            <ng-template [rnfGridCell]="list" let-row>
              <span
                class="min-w-0 truncate font-data"
                [title]="row.query ?? ''"
                >{{ row.query ?? missing }}</span
              >
            </ng-template>
          </rnf-grid-column>
          <ng-template rnfGridEmpty>
            <rnf-empty-state>
              <h2 rnfStateHeading>No playlists yet</h2>
            </rnf-empty-state>
          </ng-template>
          <ng-template rnfGridError let-error>
            <rnf-state-block tone="danger" live="assertive">
              <h2 rnfStateHeading>Could not load</h2>
              <p>{{ message(error) }}</p>
            </rnf-state-block>
          </ng-template>
        </rnf-grid>
      </app-list-frame>
    </div>
  `,
})
export class PlaylistsPage {
  private readonly router = inject(Router);
  private readonly layout = inject(Viewport).layout;
  private readonly modals = inject(RnfModals);
  private readonly toasts = inject(RnfToasts);
  private readonly flow = inject(DryRunFlow);
  private readonly api = inject(PlaylistsApi);
  private readonly invalidation = injectInvalidation<ApolloKey>();

  protected readonly phone = computed(() => this.layout() === 'tabs');
  protected readonly missing = MISSING;
  protected readonly phoneColumns = PHONE_COLUMNS;
  protected readonly message = problemMessage;

  /** The rows a running refresh asks for; 0 otherwise. */
  private refill = 0;

  protected readonly list = createWindowedList(
    fromCursorPages<PlaylistOut>((r) => {
      const fetch = (request: GridLoadRequest) =>
        playlistsList({
          query: {
            pageSize: request.pageSize,
            pageToken: request.pageToken,
          },
          throwOnError: true,
        }).then(({ data }) => data);
      return this.refill > r.pageSize
        ? refillPages(fetch, r, this.refill)
        : fetch(r);
    }),
    { rowId: (p: PlaylistOut) => p.id, pageSize: PAGE_SIZE },
  );

  protected readonly siblings = computed(() =>
    this.list.rows().map((p) => ({ kind: 'playlist' as const, id: p.id })),
  );

  constructor() {
    toObservable(computed(() => this.invalidation.version('playlists')))
      .pipe(skip(1), takeUntilDestroyed())
      .subscribe(() => this.refresh());
  }

  private refresh(): void {
    this.refill = this.list.rows().length;
    this.list.reload();
    this.refill = 0;
  }

  protected itemOf(playlist: PlaylistOut): ItemTarget;
  protected itemOf(playlist: PlaylistOut | undefined): ItemTarget | null;
  protected itemOf(playlist: PlaylistOut | undefined): ItemTarget | null {
    return playlist ? { kind: 'playlist', id: playlist.id } : null;
  }

  protected open(item: ItemTarget): void {
    if (item.kind !== 'playlist') return;
    void this.router.navigate(['/playlists', item.id]);
  }

  protected async create(): Promise<void> {
    const ref = this.modals.open<NewPlaylistDialog, unknown, string | null>(
      NewPlaylistDialog,
      { size: 'dialog' },
    );
    const name = await firstValueFrom(ref.closed, { defaultValue: null });
    if (!name) return;
    await this.add({ name, kind: 'static', ids: [] });
  }

  protected async createSmart(): Promise<void> {
    const ref = this.modals.open<
      SmartPlaylistDialog,
      unknown,
      SmartPlaylistDraft | null
    >(SmartPlaylistDialog, { size: 'dialog' });
    const draft = await firstValueFrom(ref.closed, { defaultValue: null });
    if (draft) await this.add({ ...draft, kind: 'smart' });
  }

  /** Previews and applies a new playlist, then opens it. */
  private async add(draft: PlaylistDraft): Promise<void> {
    let id = '';
    try {
      const result = await this.flow.run({
        title: 'New playlist',
        preview: () => this.api.create(draft),
        apply: async (token) => {
          const applied = await this.api.create(draft, token);
          id = applied.playlistId;
          return applied;
        },
      });
      if (result === null) return;
      await this.router.navigate(['/playlists', id]);
      this.invalidation.invalidate('playlists', 'audit');
    } catch (error) {
      this.toasts.show({ message: problemMessage(error), tone: 'danger' });
    }
  }
}
