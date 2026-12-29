import {
  afterNextRender,
  ChangeDetectionStrategy,
  Component,
  computed,
  DestroyRef,
  effect,
  inject,
  Injector,
  input,
  linkedSignal,
  OnInit,
  output,
  signal,
  untracked,
} from '@angular/core';
import { DecimalPipe } from '@angular/common';
import { takeUntilDestroyed, toObservable } from '@angular/core/rxjs-interop';
import { RouterLink } from '@angular/router';
import {
  CommandRegistry,
  hasProblemType,
  injectInvalidation,
  LocalStorageService,
  problemMessage,
} from '@rn-forge/ng/core';
import {
  createGridSelection,
  createWindowedList,
  GridColumnState,
  GridLoadRequest,
  GridSelectionModel,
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
  RnfGridColumnManager,
  RnfGridEmpty,
  RnfGridError,
  RnfGridHeader,
  RnfModals,
  RnfPopover,
  RnfPopoverTrigger,
  RnfSelectionChip,
  RnfStateActions,
  RnfStateBlock,
  RnfStateHeading,
  RnfStatusBadge,
  RnfToasts,
  RnfToolbar,
  RnfToolbarItem,
} from '@rn-forge/ng-tailwind';
import { firstValueFrom, skip } from 'rxjs';
import { fromCursorPages, refillPages } from '../../core/cursor-source';
import type { ApolloKey } from '../../core/live/invalidation-keys';
import { DurationPipe, grouped, MISSING } from '../../core/format';
import { urlState } from '../../core/url-state';
import { Viewport } from '../../core/viewport';
import { BULK_ADAPTERS } from '../bulk-edit/bulk';
import { BulkEdit } from '../bulk-edit/bulk-edit';
import { ItemTarget } from '../details/details';
import { ListFrame } from '../details/list-frame';
import { Artwork } from '../media/artwork';
import { CheckBadge } from '../media/check-badge';
import { Capability, MediaTarget, TagValue } from '../media/media';
import { displayTitle } from '../media/display-title';
import { MediaEditor } from '../media-editor/media-editor';
import { decodeTarget, encodeTarget } from '../media/target-codec';
import { Player } from '../player/player';
import { AddToPlaylist } from '../playlists/add-to-playlist';
import { SaveAsPlaylist } from '../playlists/save-as-playlist';
import { playerItem } from '../player/track-item';
import { loadColumns, saveColumns } from './column-store';
import { COLUMN_SETS, SORT_ORDERS, ColumnSetName } from './columns';
import { EXACT_FILTERS, ExactName, FilterResult } from './exact-filters';
import { FilterForm } from './filter-form';
import { FilterSheet, FilterSheetData } from './filter-sheet';
import { ExactFilters, MediaListSource, MediaRow } from './media-list';
import {
  FILTER_FIELDS,
  FILTER_LABELS,
  FilterField,
  readFilters,
  writeFilters,
} from './query-filters';
import { fromBeetsSort, toBeetsSort } from './sort';
import { SortMenu } from './sort-menu';

/** A link the empty state offers, such as where to fill the list. */
export interface WorkspaceEmptyLink {
  label: string;
  href: string;
}

/** A screen's action on the selected targets, shown in the selection toolbar. */
export interface WorkspaceAction {
  /** Stable key, used to track the button. */
  id: string;
  /** Fixed text, or text for the number of selected items. */
  label: string | ((count: number) => string);
  /** How the button looks; a `danger` action is set apart and comes last. */
  variant?: 'primary' | 'danger';
  /** Whether the action can run on these targets; unavailable renders it disabled. */
  capability(targets: readonly MediaTarget[]): Capability;
  /** `rows` are the selected rows the grid holds, in grid order. */
  run(targets: readonly MediaTarget[], rows: readonly MediaRow[]): void;
}

/** A built-in action a screen can turn off. */
export type StandardAction =
  'edit' | 'play' | 'play-all' | 'add-to-playlist' | 'save-playlist';

/** Rows asked of the source per page. */
export const WORKSPACE_PAGE_SIZE = 100;

/** The most rows Play all queues; the API's largest page. */
export const PLAY_ALL_LIMIT = 500;

/** Lists media items over a source with a named column set; the URL owns `q` and `sort`. */
@Component({
  selector: 'app-workspace',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'flex flex-col' },
  imports: [
    ListFrame,
    RnfGrid,
    RnfGridColumn,
    RnfGridColumnManager,
    RnfGridCell,
    RnfGridEmpty,
    RnfGridError,
    RnfGridHeader,
    RnfEmptyState,
    RnfStateHeading,
    RnfStateBlock,
    RnfStateActions,
    RnfButton,
    RnfField,
    RnfControl,
    RnfToolbar,
    RnfToolbarItem,
    RnfSelectionChip,
    RnfPopover,
    RnfPopoverTrigger,
    FilterForm,
    RnfStatusBadge,
    RouterLink,
    DurationPipe,
    DecimalPipe,
    SortMenu,
    Artwork,
    CheckBadge,
  ],
  template: `
    <div class="flex flex-wrap items-end gap-x-4 gap-y-2 pb-3">
      <form
        role="search"
        class="flex min-w-0 flex-1 items-start gap-2"
        [class]="phone() ? 'basis-full flex-wrap' : ''"
        (submit)="search($event)">
        <rnf-field
          class="min-w-0 flex-1 [&>.rnf-field-label]:sr-only"
          [class]="phone() ? 'basis-full' : 'max-w-[480px]'"
          label="Query"
          [error]="queryError()">
          <div class="relative">
            <input
              rnfControl
              type="search"
              [class.pr-24]="filterable()"
              [value]="draft()"
              [placeholder]="placeholder()"
              (input)="draft.set($any($event.target).value)" />
            @if (filterable() && phone()) {
              <button
                type="button"
                rnfButton
                size="sm"
                variant="ghost"
                class="absolute inset-y-0 right-1 my-auto"
                [disabled]="draftFilters() === null"
                disabledReason="The query has an OR or an open quote"
                (click)="draftFilters() !== null && openFilters()">
                {{ filtersLabel() }}
              </button>
            }
            @if (filterable() && !phone()) {
              <button
                type="button"
                rnfButton
                size="sm"
                variant="ghost"
                class="absolute inset-y-0 right-1 my-auto"
                [disabled]="draftFilters() === null"
                disabledReason="The query has an OR or an open quote"
                [rnfPopoverTriggerFor]="filterPopover">
                {{ filtersLabel() }}
              </button>
              <ng-template #filterPopover let-close="close">
                <rnf-popover label="Filters">
                  <div class="w-80 max-w-full">
                    <app-filter-form
                      [filters]="draftFilters() ?? {}"
                      [exact]="urlExact()"
                      [exactFilters]="exactFilters()"
                      (applied)="applyFilters($event); close()"
                      (cancelled)="close()" />
                  </div>
                </rnf-popover>
              </ng-template>
            }
          </div>
        </rnf-field>
        <button type="submit" rnfButton>Search</button>
        @if (phone()) {
          <app-sort-menu
            [orders]="sortOrders()"
            [current]="sortTerm()"
            (chosen)="url.sort.set($event)" />
        }
        @if (url.q()) {
          <button type="button" rnfButton variant="ghost" (click)="clear()">
            Clear
          </button>
        }
      </form>
      <ng-content select="[workspaceFilters]" />
    </div>
    @if (chips().length > 0) {
      <div data-testid="workspace-chips" class="flex flex-wrap gap-2 pb-3">
        @for (chip of chips(); track chip.label) {
          <rnf-selection-chip
            [count]="1"
            [label]="chip.label"
            [clearLabel]="'Remove ' + chip.label"
            (cleared)="chip.remove()" />
        }
      </div>
    }
    <div
      data-testid="workspace-bar"
      class="flex h-11 flex-none items-center gap-3 pb-2">
      <div
        data-testid="workspace-bar-start"
        class="flex h-full min-w-0 flex-1 items-center overflow-x-auto px-1 [scrollbar-width:none]">
        @if (count() > 0) {
          <rnf-toolbar
            ariaLabel="Selection"
            class="w-max flex-none [--rnf-toolbar-wrap:nowrap]">
            <rnf-selection-chip
              class="[--rnf-accent:var(--rnf-text)]"
              [count]="count()"
              [label]="(count() | number) + ' selected'"
              clearLabel="Clear selection"
              (cleared)="selection.clear()" />
            @if (shows('edit')) {
              <button
                type="button"
                rnfButton
                rnfToolbarItem
                [disabled]="!editCapability().available"
                [disabledReason]="editCapability().reason"
                (click)="editCapability().available && edit()">
                Edit {{ count() | number }}
              </button>
            }
            @if (shows('play')) {
              <button
                type="button"
                rnfButton
                rnfToolbarItem
                (click)="playSelected()">
                Play {{ count() | number }}
              </button>
            }
            @if (addable()) {
              <button
                type="button"
                rnfButton
                rnfToolbarItem
                (click)="addToPlaylist()">
                Add to playlist
              </button>
            }
            @for (action of orderedActions(); track action.id) {
              @if (action === firstDanger()) {
                <span
                  aria-hidden="true"
                  class="ml-3 h-6 border-l border-border pr-3"></span>
              }
              <button
                type="button"
                rnfButton
                rnfToolbarItem
                [variant]="action.variant ?? 'secondary'"
                [disabled]="!action.capability(targets()).available"
                [disabledReason]="action.capability(targets()).reason"
                (click)="
                  action.capability(targets()).available &&
                    action.run(targets(), selectedRows())
                ">
                {{ label(action) }}
              </button>
            }
          </rnf-toolbar>
        } @else if (matches() !== undefined) {
          <span
            data-testid="workspace-count"
            class="whitespace-nowrap text-sm text-muted">
            @if (phone()) {
              <span aria-hidden="true">{{ matches() | number }}</span>
              <span class="sr-only">{{ matches() | number }} matches</span>
            } @else {
              {{ matches() | number }} matches
            }
          </span>
          @if (shows('play-all')) {
            <button
              type="button"
              rnfButton
              class="ml-3 flex-none"
              [disabled]="matches() === 0 || startingPlay()"
              (click)="playAll()">
              Play all
            </button>
          }
          @if (saveable()) {
            <button
              type="button"
              rnfButton
              class="ml-3 flex-none"
              [disabled]="matches() === 0"
              (click)="saveAsPlaylist()">
              Save as playlist
            </button>
          }
        }
      </div>
      @if (columnsReady() && !phone()) {
        <rnf-grid-column-manager
          class="flex-none"
          [grid]="grid"
          [columnState]="columnState()"
          (columnStateChange)="onColumns($event)" />
      }
    </div>
    <app-list-frame
      #frame
      class="min-h-0 flex-1"
      [siblings]="siblings()"
      (played)="playTarget($event)">
      <rnf-grid
        #grid
        class="min-h-0 min-w-0 flex-1"
        [columnState]="gridColumns()"
        (columnStateChange)="onColumns($event)"
        [resizable]="!phone()"
        [list]="list"
        [selection]="selection"
        [rowClick]="frame.rowClick()"
        (rowFocus)="frame.show($event?.row?.target ?? null)"
        (rowActivate)="frame.activate($event.row.target)"
        [sort]="sort()"
        (sortChange)="onSort($event)"
        [reorderable]="reorderable()"
        (rowMove)="moveRow($event)">
        @for (col of columnSet(); track col.id) {
          <rnf-grid-column
            [id]="col.id"
            [header]="col.header"
            [width]="col.width"
            [sortable]="col.sortable"
            [align]="col.align"
            [visible]="col.visible"
            [hideable]="col.hideable || (phone() && col.id !== 'title')">
            @if (col.cell === 'artwork') {
              <ng-template rnfGridHeader>
                <span class="sr-only">{{ col.header }}</span>
              </ng-template>
            }
            <ng-template [rnfGridCell]="list" let-row>
              @let value = row.values[col.id];
              @if (col.cell === 'title') {
                <div
                  data-testid="title-cell"
                  class="flex w-full min-w-0 items-center gap-2">
                  <div class="min-w-0 flex-1 leading-tight">
                    <span
                      class="block truncate font-semibold text-fg"
                      [title]="title(row)"
                      >{{ title(row) }}</span
                    >
                    @if (filled(row.values['artist']); as artist) {
                      <div
                        data-testid="title-artist"
                        class="truncate text-xs text-muted"
                        [title]="artist">
                        {{ artist }}
                      </div>
                    }
                    @if (phone() && row.findings) {
                      <div class="flex flex-wrap gap-1">
                        @for (finding of row.findings; track $index) {
                          <rnf-status-badge tone="danger" [label]="finding" />
                        }
                      </div>
                    }
                  </div>
                  @if (
                    !formatShown() && filled(row.values['format']);
                    as format
                  ) {
                    <rnf-status-badge
                      class="flex-none"
                      tone="info"
                      [label]="format" />
                  }
                </div>
              } @else if (col.cell === 'artwork') {
                <app-artwork
                  class="aspect-square w-full"
                  [url]="artworkUrl(row)"
                  [size]="64" />
              } @else if (col.cell === 'check' && row.state) {
                <app-check-badge
                  [state]="row.state"
                  [missing]="row.missing ?? []"
                  [limit]="2"
                  [choosable]="true"
                  (choose)="url.missing.set($event)" />
              } @else if (col.cell === 'findings' && row.findings) {
                <div class="flex min-w-0 flex-wrap gap-1">
                  @for (finding of row.findings; track $index) {
                    <rnf-status-badge tone="danger" [label]="finding" />
                  }
                </div>
              } @else if (value === null || value === undefined) {
                {{ missing }}
              } @else {
                @switch (col.cell) {
                  @case ('duration') {
                    {{ number(value) | duration }}
                  }
                  @case ('text') {
                    <span class="min-w-0 truncate" [title]="value">{{
                      value
                    }}</span>
                  }
                  @case ('list') {
                    <span class="min-w-0 truncate" [title]="listText(value)">{{
                      listText(value)
                    }}</span>
                  }
                  @case ('bitrate') {
                    {{ kbps(value) }}
                  }
                  @case ('path') {
                    <span class="min-w-0 truncate font-mono" [title]="value">{{
                      value
                    }}</span>
                  }
                  @default {
                    {{ value }}
                  }
                }
              }
            </ng-template>
          </rnf-grid-column>
        }
        <ng-template rnfGridEmpty>
          <rnf-empty-state>
            <h2 rnfStateHeading data-testid="workspace-empty">
              {{ emptyMessage() }}
            </h2>
            @if (!requireNothing() && emptyHint(); as hint) {
              <p data-testid="workspace-empty-hint">{{ hint }}</p>
            }
            @if (!requireNothing() && emptyLink(); as link) {
              <div rnfStateActions>
                <a
                  rnfButton
                  data-testid="workspace-empty-link"
                  [routerLink]="link.href">
                  {{ link.label }}
                </a>
              </div>
            }
          </rnf-empty-state>
        </ng-template>
        <ng-template rnfGridError let-error>
          @if (!queryError()) {
            <rnf-state-block tone="danger" live="assertive">
              <h2 rnfStateHeading>Could not load</h2>
              <p data-testid="workspace-error">{{ message(error) }}</p>
            </rnf-state-block>
          }
        </ng-template>
      </rnf-grid>
    </app-list-frame>
  `,
})
export class Workspace implements OnInit {
  readonly source = input.required<MediaListSource>();
  readonly columns = input.required<ColumnSetName>();
  readonly baseQuery = input('');
  /** The route's own filters, sent beside the query. */
  readonly exact = input<ExactFilters>({});
  /** The URL's exact filters the source accepts; the workspace owns them. */
  readonly exactFilters = input<readonly ExactName[]>([]);
  readonly emptyText = input('Nothing to show');
  readonly emptyLink = input<WorkspaceEmptyLink | null>(null);
  /** A line under the empty heading. */
  readonly emptyHint = input<string | null>(null);
  /** Replaces the search box's placeholder. */
  readonly searchPlaceholder = input<string | null>(null);
  readonly bulkActions = input<readonly WorkspaceAction[]>([]);
  /** Targets to select once the first load ends; those no longer listed are left out. */
  readonly initialSelection = input<readonly MediaTarget[]>([]);
  /** The screen's actions with the `danger` ones last. */
  protected readonly orderedActions = computed(() =>
    [...this.bulkActions()].sort(
      (a, b) => Number(a.variant === 'danger') - Number(b.variant === 'danger'),
    ),
  );
  protected readonly firstDanger = computed(() =>
    this.orderedActions().find((a) => a.variant === 'danger'),
  );
  /** Standard actions this screen turns off. */
  readonly hiddenActions = input<readonly StandardAction[]>([]);
  /** When true, no source call is made until the URL carries a `q`. */
  readonly requireQuery = input(false);
  /** Whether rows can be moved; a moved row stays put until the next reload. */
  readonly reorderable = input(false);
  readonly rowMoved = output<{ from: number; to: number }>();
  /** The loaded rows are being fetched again, which restores the source's order. */
  readonly reloaded = output<void>();

  protected readonly missing = MISSING;
  protected readonly message = problemMessage;
  protected readonly url = urlState();
  private readonly injector = inject(Injector);
  private readonly destroyRef = inject(DestroyRef);
  private readonly invalidation = injectInvalidation<ApolloKey>();
  private readonly toasts = inject(RnfToasts);
  private readonly modals = inject(RnfModals);
  private readonly storage = inject(LocalStorageService);
  private readonly player = inject(Player);
  private readonly playlists = inject(AddToPlaylist);
  private readonly saving = inject(SaveAsPlaylist);
  private readonly commands = inject(CommandRegistry, { optional: true });
  private readonly editor = inject(MediaEditor, { optional: true });
  private readonly layout = inject(Viewport).layout;
  protected readonly phone = computed(() => this.layout() === 'tabs');
  /** Whether Play all is fetching. */
  protected readonly startingPlay = signal(false);

  protected readonly draft = linkedSignal(() => this.url.q() ?? '');
  protected readonly hasQuery = computed(
    () => (this.url.q() ?? '').trim() !== '',
  );
  /** The listed URL params that are set. */
  protected readonly urlExact = computed((): ExactFilters => {
    const exact: Partial<Record<ExactName, string>> = {};
    for (const name of this.exactFilters()) {
      const value = this.url[name]();
      if (value?.trim()) exact[name] = value;
    }
    return exact;
  });
  private readonly allExact = computed((): ExactFilters => ({
    ...this.exact(),
    ...this.urlExact(),
  }));
  protected readonly requireNothing = computed(
    () =>
      this.requireQuery() &&
      !this.hasQuery() &&
      Object.keys(this.urlExact()).length === 0,
  );
  protected readonly emptyMessage = computed(() =>
    this.requireNothing() ? 'Nothing searched yet' : this.emptyText(),
  );
  protected readonly placeholder = computed(
    () =>
      this.searchPlaceholder() ??
      (this.baseQuery().trim() !== ''
        ? 'Search within this view…'
        : 'Search the library…'),
  );
  protected readonly matches = computed(() =>
    this.requireNothing() || this.list.error() !== undefined
      ? undefined
      : this.list.totalSize(),
  );
  protected readonly queryError = computed(() =>
    hasProblemType(this.list.error(), '/problems/invalid-query')
      ? problemMessage(this.list.error())
      : null,
  );

  protected readonly filterable = computed(
    () => this.source().kind === 'track',
  );
  /** The searched query's filters, which the count and the chips show. */
  protected readonly filters = computed(() => readFilters(this.url.q() ?? ''));
  /** The box's filters, typed text included, which the form edits. */
  protected readonly draftFilters = computed(() => readFilters(this.draft()));
  protected readonly chips = computed(() => {
    const filters = this.filterable() ? (this.filters() ?? {}) : {};
    const exact = this.urlExact();
    return FILTER_FIELDS.flatMap((field) => {
      const chips: { label: string; remove: () => void }[] = [];
      const name = this.exactFilters().find((n) => EXACT_FILTERS[n] === field);
      if (name && exact[name]) {
        chips.push({
          label: `${FILTER_LABELS[field]}: ${exact[name]}`,
          remove: () => this.url[name].set(null),
        });
      }
      const value = filters[field];
      if (value !== undefined) {
        const verb = field === 'year' ? 'is' : 'contains';
        chips.push({
          label: `${FILTER_LABELS[field]} ${verb} ${value}`,
          remove: () => this.removeFilter(field),
        });
      }
      return chips;
    });
  });
  protected readonly filtersLabel = computed(() => {
    const count = this.chips().length;
    return count > 0 ? `Filters (${count})` : 'Filters';
  });

  protected readonly columnSet = computed(() => COLUMN_SETS[this.columns()]);
  protected readonly columnState = linkedSignal(() =>
    loadColumns(this.storage, this.columns()),
  );
  /**
   * The column manager waits for this: inside `@if` it would otherwise read the
   * grid's columns before their inputs are set.
   */
  protected readonly columnsReady = signal(false);
  /** The stored columns; below 820 px only Title, which is never stored. */
  protected readonly gridColumns = computed(() =>
    this.phone()
      ? this.columnState().map((c) => ({ ...c, visible: c.id === 'title' }))
      : this.columnState(),
  );
  /** Whether the Format column is on screen, which makes the title's badge redundant. */
  protected readonly formatShown = computed(() =>
    this.gridColumns().some((c) => c.id === 'format' && c.visible),
  );
  private readonly query = computed(() =>
    [this.baseQuery(), this.url.q() ?? '']
      .map((part) => part.trim())
      .filter((part) => part !== '')
      .join(' '),
  );
  /** The list's filter: the query and each exact filter. */
  private readonly listFilter = computed((): Record<string, string> => ({
    ...(this.allExact() as Record<string, string>),
    q: this.query(),
  }));
  protected readonly sort = computed(() => fromBeetsSort(this.url.sort()));
  protected readonly sortOrders = computed(() => SORT_ORDERS[this.columns()]);
  /** The URL's sort as the menu's terms spell it, so `title` checks `title+`. */
  protected readonly sortTerm = computed(
    () => toBeetsSort(this.sort()) || null,
  );
  protected list!: WindowedList<MediaRow, string>;
  /** The rows a running refresh asks for; 0 otherwise. */
  private refill = 0;
  /** Whether a refresh has yet to load. */
  private refreshing = false;
  /** Whether a refresh waits for the drawer to close. */
  private putOff = false;
  private readonly bulkEdit = inject(BulkEdit);
  private readonly adapters = inject(BULK_ADAPTERS, { optional: true });
  protected selection!: GridSelectionModel<MediaRow, string>;
  protected readonly count = computed(() => this.selection.count() ?? 0);
  /** `count` for the host page, which binds before `selection` exists. */
  readonly selectionCount = signal(0);
  protected readonly targets = computed((): MediaTarget[] => {
    const state = this.selection.state();
    if (state.mode !== 'ids') return [];
    return state.ids
      .map((id) => decodeTarget(id))
      .filter((t): t is MediaTarget => t !== null);
  });
  protected readonly selectedRows = computed(() =>
    this.list.rows().filter((row) => this.selection.isSelected(row)),
  );
  protected readonly siblings = computed(() =>
    this.list.rows().map((r) => r.target),
  );
  protected readonly editCapability = computed((): Capability => {
    const adapter = this.adapters?.[this.source().kind];
    if (!adapter) return { available: false };
    return adapter.capability?.() ?? { available: true };
  });

  constructor() {
    afterNextRender(() => this.columnsReady.set(true));
    effect(() => {
      const next = this.listFilter();
      if (!this.list) return;
      untracked(() => {
        const current = this.list.filter();
        const names = Object.keys({ ...current, ...next });
        if (names.some((name) => current[name] !== next[name])) {
          this.list.setFilter(next);
        }
      });
    });
  }

  ngOnInit(): void {
    this.list = createWindowedList(
      fromCursorPages<MediaRow>((r) => {
        if (this.requireNothing()) {
          return Promise.resolve({ items: [], totalSize: 0 });
        }
        const fetch = (request: GridLoadRequest) => {
          const { q, ...exact } = request.filter;
          return this.source().fetch(
            request.pageToken ?? null,
            request.pageSize,
            String(q ?? ''),
            toBeetsSort(request.sort),
            exact as ExactFilters,
          );
        };
        return this.refill > r.pageSize
          ? refillPages(fetch, r, this.refill)
          : fetch(r);
      }),
      {
        rowId: (row: MediaRow) => encodeTarget(row.target),
        pageSize: WORKSPACE_PAGE_SIZE,
        sort: this.sort(),
        filter: this.listFilter(),
        injector: this.injector,
      },
    );
    this.selection = createGridSelection(this.list, {
      mode: 'multi',
      injector: this.injector,
    });
    effect(() => this.selectionCount.set(this.count()), {
      injector: this.injector,
    });
    this.refreshOnChange();
    this.selectInitial();
    this.commands?.register(
      [
        {
          id: 'add-selection-playlist',
          label: 'Add selection to playlist',
          group: 'Library',
          enabled: () => this.addable() && this.count() > 0,
          run: () => this.addToPlaylist(),
        },
        {
          id: 'save-query-playlist',
          label: 'Save query as playlist',
          group: 'Library',
          enabled: () => this.saveable() && !!this.matches(),
          run: () => this.saveAsPlaylist(),
        },
      ],
      this.destroyRef,
    );
  }

  private selectInitial(): void {
    if (this.initialSelection().length === 0) return;
    const applied = effect(
      () => {
        if (this.list.loading() || this.list.totalSize() === undefined) return;
        applied.destroy();
        untracked(() => {
          this.selection.state.set({
            mode: 'ids',
            ids: this.initialSelection().map(encodeTarget),
          });
          this.pruneSelection();
        });
      },
      { injector: this.injector },
    );
  }

  /** Reloads the loaded rows when the library behind the source changes. */
  private refreshOnChange(): void {
    const keys: readonly ApolloKey[] = [
      this.source().kind === 'inbox' ? 'inbox' : 'tracks',
      ...(this.source().refreshOn ?? []),
    ];
    toObservable(
      computed(() =>
        keys.reduce((sum, key) => sum + this.invalidation.version(key), 0),
      ),
      { injector: this.injector },
    )
      .pipe(skip(1), takeUntilDestroyed(this.destroyRef))
      .subscribe(() => {
        // A filtered list would drop the row under the open drawer.
        if (this.editor?.current() && Object.keys(this.allExact()).length > 0) {
          this.putOff = true;
        } else {
          this.refresh();
        }
      });
    effect(
      () => {
        if (this.editor?.current() || !this.putOff) return;
        this.putOff = false;
        untracked(() => this.refresh());
      },
      { injector: this.injector },
    );
    effect(
      () => {
        if (this.list.loading() || !this.refreshing) return;
        this.refreshing = false;
        untracked(() => this.pruneSelection());
      },
      { injector: this.injector },
    );
  }

  /** Fetches the loaded rows again. */
  reload(): void {
    this.refresh();
  }

  private refresh(): void {
    this.reloaded.emit();
    this.refreshing = true;
    this.refill = this.list.rows().length;
    this.list.reload();
    this.refill = 0;
  }

  /** Drops selected ids that left the list, once the whole list is loaded. */
  private pruneSelection(): void {
    const state = this.selection.state();
    if (
      state.mode !== 'ids' ||
      this.list.error() !== undefined ||
      this.list.hasMore()
    ) {
      return;
    }
    const loaded = new Set(this.list.rows().map((r) => this.list.rowId(r)));
    this.selection.state.set({
      mode: 'ids',
      ids: state.ids.filter((id) => loaded.has(id)),
    });
  }

  protected search(event: Event): void {
    event.preventDefault();
    this.url.q.set(this.draft().trim() || null);
  }

  protected clear(): void {
    this.url.q.set(null);
  }

  protected async openFilters(): Promise<void> {
    const ref = this.modals.open<
      FilterSheet,
      FilterSheetData,
      FilterResult | null
    >(FilterSheet, {
      size: 'drawer',
      data: {
        filters: this.draftFilters() ?? {},
        exact: this.urlExact(),
        exactFilters: this.exactFilters(),
      },
    });
    const result = await firstValueFrom(ref.closed, {
      defaultValue: undefined,
    });
    if (result) this.applyFilters(result);
  }

  protected applyFilters({ filters, exact }: FilterResult): void {
    const next = writeFilters(this.draft(), filters);
    // The URL may already hold `next`, which would leave the box as typed.
    this.draft.set(next);
    this.url.q.set(next || null);
    for (const name of this.exactFilters()) {
      this.url[name].set(exact[name] ?? null);
    }
  }

  protected removeFilter(field: FilterField): void {
    const q = this.url.q() ?? '';
    this.url.q.set(writeFilters(q, { ...this.filters(), [field]: '' }) || null);
  }

  /** Plays the list from the top, in its own order, up to the limit. */
  protected async playAll(): Promise<void> {
    this.startingPlay.set(true);
    try {
      const { items, totalSize } = await this.source().fetch(
        null,
        PLAY_ALL_LIMIT,
        this.query(),
        toBeetsSort(this.list.sort()),
        this.allExact(),
      );
      this.player.play(items.map(playerItem));
      if (totalSize && totalSize > PLAY_ALL_LIMIT) {
        this.toasts.show({
          message: `Playing the first ${PLAY_ALL_LIMIT} of ${grouped(totalSize)}`,
          tone: 'info',
        });
      }
    } catch (error) {
      this.toasts.show({ message: problemMessage(error), tone: 'danger' });
    } finally {
      this.startingPlay.set(false);
    }
  }

  protected shows(action: StandardAction): boolean {
    return !this.hiddenActions().includes(action);
  }

  /** Whether the selection can be added to a playlist, which holds only tracks. */
  protected addable(): boolean {
    return this.shows('add-to-playlist') && this.source().kind === 'track';
  }

  protected addToPlaylist(): void {
    void this.playlists.run(
      this.targets().flatMap((t) => (t.kind === 'track' ? [t.id] : [])),
    );
  }

  /** Whether the list can be saved as a playlist, which holds only tracks. */
  protected saveable(): boolean {
    return this.shows('save-playlist') && this.source().kind === 'track';
  }

  protected saveAsPlaylist(): void {
    void this.saving.run({
      source: this.source(),
      query: this.query(),
      sort: toBeetsSort(this.list.sort()),
      exact: this.allExact(),
      count: this.matches() ?? 0,
    });
  }

  protected playSelected(): void {
    this.player.play(this.selectedRows().map(playerItem));
  }

  protected label(action: WorkspaceAction): string {
    return typeof action.label === 'string'
      ? action.label
      : action.label(this.count());
  }

  protected edit(): void {
    void this.bulkEdit.open(this.targets());
  }

  /** Plays the row the details panel shows. */
  protected playTarget(target: ItemTarget): void {
    const id = encodeTarget(target as MediaTarget);
    const row = this.list.rows().find((r) => this.list.rowId(r) === id);
    if (row) this.player.play([playerItem(row)]);
  }

  protected onSort(sorts: readonly SortState[] | undefined): void {
    this.url.sort.set(toBeetsSort(sorts ?? []) || null);
  }

  protected moveRow({ from, to }: { from: number; to: number }): void {
    this.list.moveRow!(from, to);
    this.rowMoved.emit({ from, to });
  }

  protected number(value: TagValue): number | null {
    return typeof value === 'number' ? value : null;
  }

  protected onColumns(state: readonly GridColumnState[] | undefined): void {
    if (state === undefined || this.phone()) return;
    this.columnState.set([...state]);
    saveColumns(this.storage, this.columns(), state);
  }

  protected artworkUrl(row: MediaRow): string | null {
    return playerItem(row).artworkSrc;
  }

  protected title(row: MediaRow): string {
    return displayTitle(
      String(row.values['title'] ?? ''),
      String(row.values['path'] ?? ''),
    );
  }

  /** The text of a value, or null when it is missing or blank. */
  protected filled(value: TagValue | undefined): string | null {
    return typeof value === 'string' && value.trim() ? value : null;
  }

  protected kbps(value: TagValue): string {
    return typeof value === 'number'
      ? `${Math.round(value / 1000)} kbps`
      : String(value);
  }

  protected listText(value: TagValue): string {
    return Array.isArray(value) ? value.join(', ') : String(value);
  }
}
