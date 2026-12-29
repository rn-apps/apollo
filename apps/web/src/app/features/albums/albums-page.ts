import { DecimalPipe } from '@angular/common';
import {
  ChangeDetectionStrategy,
  Component,
  computed,
  effect,
  inject,
  linkedSignal,
  signal,
  untracked,
} from '@angular/core';
import { takeUntilDestroyed, toObservable } from '@angular/core/rxjs-interop';
import { Router, RouterLink } from '@angular/router';
import {
  hasProblemType,
  injectInvalidation,
  problemMessage,
} from '@rn-forge/ng/core';
import {
  createWindowedList,
  GridColumnState,
  GridLoadRequest,
  SortState,
  WindowedList,
} from '@rn-forge/ng/data';
import {
  RnfButton,
  RnfControl,
  RnfEmptyState,
  RnfField,
  RnfGrid,
  RnfGridCell,
  RnfGridColumn,
  RnfGridEmpty,
  RnfGridError,
  RnfStateActions,
  RnfStateBlock,
  RnfStateHeading,
  RnfToasts,
} from '@rn-forge/ng-tailwind';
import { skip } from 'rxjs';
import { albumsList, albumTracksList, type AlbumOut } from '../../api/client';
import { fromCursorPages, refillPages } from '../../core/cursor-source';
import { MISSING } from '../../core/format';
import type { ApolloKey } from '../../core/live/invalidation-keys';
import { urlState } from '../../core/url-state';
import { Viewport } from '../../core/viewport';
import { ItemTarget } from '../../domain/details/details';
import { ListFrame } from '../../domain/details/list-frame';
import { Player } from '../../domain/player/player';
import { trackPlayerItem } from '../../domain/player/track-item';
import { toBeetsSort } from '../../domain/workspace/sort';
import { SortMenu } from '../../domain/workspace/sort-menu';
import { toRow } from '../../domain/workspace/track-row';
import { PageHero } from '../../shell/page-hero';
import { albumLine } from './album-line';
import {
  ALBUM_ORDERS,
  albumSort,
  nextAlbumSort,
  toGridSort,
} from './album-sort';

/** Albums requested per page. */
export const ALBUMS_PAGE_SIZE = 100;

/** The most tracks Play queues; the API's largest page. */
const PLAY_LIMIT = 500;

/** Below 820 px only Album shows. */
const PHONE_COLUMNS: GridColumnState[] = [
  { id: 'albumartist', visible: false, width: '1fr' },
  { id: 'album', visible: true, width: '1fr' },
  { id: 'year', visible: false, width: '96px' },
  { id: 'genre', visible: false, width: '160px' },
  { id: 'track_count', visible: false, width: '96px' },
  { id: 'discCount', visible: false, width: '96px' },
];

/** The library's albums, in the list frame; the URL owns `q` and `sort`. */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    DecimalPipe,
    ListFrame,
    PageHero,
    RnfButton,
    RnfControl,
    RnfEmptyState,
    RnfField,
    RnfGrid,
    RnfGridCell,
    RnfGridColumn,
    RnfGridEmpty,
    RnfGridError,
    RnfStateActions,
    RnfStateBlock,
    RnfStateHeading,
    RouterLink,
    SortMenu,
  ],
  selector: 'app-albums-page',
  host: { class: 'flex h-full min-h-0 flex-col' },
  template: `
    <app-page-hero title="Albums">
      @if (total() !== undefined) {
        <span heroMeta>{{ total() | number }} albums</span>
      }
    </app-page-hero>
    <div class="flex min-h-0 flex-1 flex-col px-4 py-4 md:px-8 md:py-5">
      <form
        role="search"
        class="flex items-start gap-2 pb-3"
        [class.flex-wrap]="phone()"
        (submit)="search($event)">
        <rnf-field
          class="min-w-0 flex-1 [&>.rnf-field-label]:sr-only"
          [class]="phone() ? 'basis-full' : 'max-w-[480px]'"
          label="Filter albums"
          [error]="queryError()">
          <input
            rnfControl
            type="search"
            placeholder="Filter by artist or album"
            [value]="draft()"
            (input)="draft.set($any($event.target).value)" />
        </rnf-field>
        <button type="submit" rnfButton>Search</button>
        @if (phone()) {
          <app-sort-menu
            [orders]="orders"
            [current]="term()"
            (chosen)="url.sort.set($event)" />
        }
        @if (url.q()) {
          <button type="button" rnfButton variant="ghost" (click)="clear()">
            Clear
          </button>
        }
      </form>
      <app-list-frame
        #frame
        class="min-h-0 flex-1"
        [siblings]="siblings()"
        (opened)="open($event)"
        (played)="play($event)">
        <rnf-grid
          class="min-h-0 min-w-0 flex-1"
          [list]="list"
          [sort]="gridSort()"
          [columnState]="phone() ? phoneColumns : columnState()"
          (columnStateChange)="onColumns($event)"
          [resizable]="!phone()"
          [rowClick]="frame.rowClick()"
          (rowFocus)="frame.show(itemOf($event?.row))"
          (rowActivate)="frame.activate(itemOf($event.row))">
          <rnf-grid-column id="albumartist" header="Album artist" width="1fr">
            <ng-template [rnfGridCell]="list" let-row>
              @if ((row.albumartist ?? null) !== null) {
                <span class="min-w-0 truncate" [title]="row.albumartist">{{
                  row.albumartist
                }}</span>
              } @else {
                {{ missing }}
              }
            </ng-template>
          </rnf-grid-column>
          <rnf-grid-column
            id="album"
            header="Album"
            width="1fr"
            [sortable]="true">
            <ng-template [rnfGridCell]="list" let-row>
              @if (phone()) {
                <div class="min-w-0 flex-1 leading-tight">
                  <a
                    class="block truncate font-semibold text-fg hover:underline focus-visible:underline"
                    data-testid="album-link"
                    [title]="row.album"
                    [routerLink]="['/albums', row.id]"
                    (click)="$event.stopPropagation()"
                    >{{ row.album }}</a
                  >
                  <div
                    data-testid="album-line"
                    class="truncate text-xs text-muted"
                    [title]="line(row)">
                    {{ line(row) }}
                  </div>
                </div>
              } @else {
                <a
                  class="min-w-0 truncate font-semibold text-fg hover:underline focus-visible:underline"
                  data-testid="album-link"
                  [title]="row.album"
                  [routerLink]="['/albums', row.id]"
                  (click)="$event.stopPropagation()"
                  >{{ row.album }}</a
                >
              }
            </ng-template>
          </rnf-grid-column>
          <rnf-grid-column
            id="year"
            header="Year"
            width="96px"
            align="end"
            [sortable]="true">
            <ng-template [rnfGridCell]="list" let-row>
              {{ row.year ?? missing }}
            </ng-template>
          </rnf-grid-column>
          <rnf-grid-column id="genre" header="Genre" width="160px">
            <ng-template [rnfGridCell]="list" let-row>
              @if ((row.genre ?? null) !== null) {
                <span class="min-w-0 truncate" [title]="row.genre">{{
                  row.genre
                }}</span>
              } @else {
                {{ missing }}
              }
            </ng-template>
          </rnf-grid-column>
          <rnf-grid-column
            id="track_count"
            header="Tracks"
            width="96px"
            align="end"
            [sortable]="true">
            <ng-template [rnfGridCell]="list" let-row>
              {{ row.trackCount | number }}
            </ng-template>
          </rnf-grid-column>
          <rnf-grid-column
            id="discCount"
            header="Discs"
            width="96px"
            align="end">
            <ng-template [rnfGridCell]="list" let-row>
              {{ row.discCount | number }}
            </ng-template>
          </rnf-grid-column>
          <ng-template rnfGridEmpty>
            <rnf-empty-state>
              <h2 rnfStateHeading>
                {{ url.q() ? 'No albums match' : 'No albums' }}
              </h2>
              @if (!url.q()) {
                <div rnfStateActions>
                  <a rnfButton routerLink="/jobs">Scan the library on Jobs</a>
                </div>
              }
            </rnf-empty-state>
          </ng-template>
          <ng-template rnfGridError let-error>
            @if (!queryError()) {
              <rnf-state-block tone="danger" live="assertive">
                <h2 rnfStateHeading>Could not load</h2>
                <p data-testid="albums-error">{{ message(error) }}</p>
              </rnf-state-block>
            }
          </ng-template>
        </rnf-grid>
      </app-list-frame>
    </div>
  `,
})
export class AlbumsPage {
  private readonly router = inject(Router);
  private readonly layout = inject(Viewport).layout;
  private readonly player = inject(Player);
  private readonly toasts = inject(RnfToasts);
  protected readonly phone = computed(() => this.layout() === 'tabs');

  protected readonly missing = MISSING;
  protected readonly line = albumLine;
  protected readonly orders = ALBUM_ORDERS;
  protected readonly phoneColumns = PHONE_COLUMNS;
  /** The resized columns; the grid's own until a resize. */
  protected readonly columnState = signal<GridColumnState[] | undefined>(
    undefined,
  );
  protected readonly message = problemMessage;
  protected readonly url = urlState();
  protected readonly draft = linkedSignal(() => this.url.q() ?? '');
  protected readonly term = computed(() => albumSort(this.url.sort()));
  protected readonly gridSort = computed(() => toGridSort(this.term()));

  /** The rows a running refresh asks for; 0 otherwise. */
  private refill = 0;

  private readonly pages = createWindowedList(
    fromCursorPages<AlbumOut>((r) => {
      const fetch = (request: GridLoadRequest) =>
        albumsList({
          query: {
            pageSize: request.pageSize,
            pageToken: request.pageToken,
            q: (request.filter['q'] as string | null) || undefined,
            sort: toBeetsSort(request.sort) || null,
          },
          throwOnError: true,
        }).then(({ data }) => data);
      return this.refill > r.pageSize
        ? refillPages(fetch, r, this.refill)
        : fetch(r);
    }),
    {
      rowId: (album: AlbumOut) => album.id,
      pageSize: ALBUMS_PAGE_SIZE,
      sort: this.gridSort(),
      filter: { q: this.url.q() },
    },
  );

  /** The list the grid sees: its asc/desc toggle is mapped to the API's cycle. */
  protected readonly list: WindowedList<AlbumOut, string> = {
    ...this.pages,
    setSort: (next) => this.setSort(next),
  };

  /** The hero's album count; none while it is unknown or the list failed. */
  protected readonly total = computed(() =>
    this.pages.error() === undefined ? this.pages.totalSize() : undefined,
  );

  protected readonly siblings = computed(() =>
    this.pages.rows().map((a) => ({ kind: 'album' as const, id: a.id })),
  );

  protected readonly queryError = computed(() =>
    hasProblemType(this.pages.error(), '/problems/invalid-query')
      ? problemMessage(this.pages.error())
      : null,
  );

  constructor() {
    const invalidation = injectInvalidation<ApolloKey>();
    toObservable(computed(() => invalidation.version('albums')))
      .pipe(skip(1), takeUntilDestroyed())
      .subscribe(() => this.refresh());
    effect(() => {
      const q = this.url.q();
      untracked(() => {
        if (q !== this.pages.filter()['q']) this.pages.setFilter({ q });
      });
    });
  }

  private refresh(): void {
    this.refill = this.pages.rows().length;
    this.pages.reload();
    this.refill = 0;
  }

  protected onColumns(state: readonly GridColumnState[] | undefined): void {
    if (state !== undefined && !this.phone()) this.columnState.set([...state]);
  }

  protected search(event: Event): void {
    event.preventDefault();
    this.url.q.set(this.draft().trim() || null);
  }

  protected clear(): void {
    this.url.q.set(null);
  }

  protected itemOf(album: AlbumOut): ItemTarget;
  protected itemOf(album: AlbumOut | undefined): ItemTarget | null;
  protected itemOf(album: AlbumOut | undefined): ItemTarget | null {
    return album ? { kind: 'album', id: album.id } : null;
  }

  protected open(item: ItemTarget): void {
    if (item.kind !== 'album') return;
    void this.router.navigate(['/albums', item.id]);
  }

  /** Plays the album in disc and track order. */
  protected async play(item: ItemTarget): Promise<void> {
    if (item.kind !== 'album') return;
    try {
      const { data } = await albumTracksList({
        path: { album_id: item.id },
        query: { pageSize: PLAY_LIMIT, sort: 'disc+ track+' },
        throwOnError: true,
      });
      this.player.play(data.items.map(toRow).map(trackPlayerItem));
    } catch (error) {
      this.toasts.show({ message: problemMessage(error), tone: 'danger' });
    }
  }

  private setSort(next: readonly SortState[]): void {
    // The grid syncing to the URL passes its `sort` input back unchanged.
    if (toBeetsSort(next) === toBeetsSort(this.gridSort())) {
      this.pages.setSort(next);
      return;
    }
    // A click: a Shift-click appends a key, and clearing leaves none.
    const key = next[next.length - 1]?.key ?? this.gridSort()[0].key;
    const term = nextAlbumSort(this.term(), key);
    this.url.sort.set(term);
    this.pages.setSort(toGridSort(term));
  }
}
