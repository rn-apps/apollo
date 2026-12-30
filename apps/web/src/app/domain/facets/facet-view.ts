import { DecimalPipe } from '@angular/common';
import {
  ChangeDetectionStrategy,
  Component,
  computed,
  effect,
  inject,
  Injector,
  input,
  OnInit,
  output,
  signal,
  untracked,
} from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import {
  createWindowedList,
  fromArray,
  SortState as GridSortState,
  WindowedList,
} from '@rn-forge/ng/data';
import {
  RnfControl,
  RnfField,
  RnfGrid,
  RnfGridCell,
  RnfGridColumn,
  RnfGridEmpty,
} from '@rn-forge/ng-tailwind';
import { ItemTarget } from '../details/details';
import { ListFrame } from '../details/list-frame';
import { FacetRow, SortState, sortFacets, toggleSort } from './facet-sort';

/**
 * Counted values of a field, as a compact `list` or a sortable, filterable
 * `table` on ngkit's grid. Both share one sort and one drill-down link. The
 * table is in the list frame, so with a `field` a click shows the value's
 * details.
 */
@Component({
  selector: 'app-facet-view',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'flex flex-col' },
  imports: [
    DecimalPipe,
    RouterLink,
    ListFrame,
    RnfField,
    RnfControl,
    RnfGrid,
    RnfGridColumn,
    RnfGridCell,
    RnfGridEmpty,
  ],
  template: `
    @if (rows().length === 0 && !searchable()) {
      <p data-testid="facet-empty">No {{ label() }} indexed</p>
    } @else if (variant() === 'list') {
      @if (searchable()) {
        <rnf-field
          class="pb-2 [&>.rnf-field-label]:sr-only"
          [label]="'Filter ' + label()">
          <input
            rnfControl
            type="search"
            [placeholder]="'Filter ' + label()"
            [value]="filter()"
            (input)="onFilter($any($event.target).value)" />
        </rnf-field>
      }
      @if (rows().length === 0) {
        <p data-testid="facet-empty">
          No {{ label() }} {{ filter() ? 'match' : 'indexed' }}
        </p>
      }
      <ul>
        @for (row of listed(); track row.value) {
          <li
            [class]="
              choosable()
                ? 'relative flex items-center gap-2 rounded-control px-2 text-xs ' +
                  (row.value === current()
                    ? 'bg-(--apollo-nav-active-bg)'
                    : 'hover:bg-surface-2')
                : ''
            ">
            @if (choosable()) {
              <button
                type="button"
                class="min-w-0 flex-1 cursor-pointer truncate py-1.5 text-left after:absolute after:inset-0 pointer-coarse:py-3"
                [class]="
                  row.value === current()
                    ? 'font-semibold text-accent'
                    : 'text-muted'
                "
                [attr.aria-pressed]="row.value === current()"
                (click)="choose.emit(row.value)">
                {{ row.value }}
              </button>
            } @else {
              <a data-testid="facet-link" [routerLink]="target(row.value)">{{
                row.value
              }}</a>
            }
            <span
              data-testid="facet-count"
              class="font-data text-[11px] tabular-nums text-info"
              >{{ row.count | number }}</span
            >
          </li>
        }
      </ul>
    } @else {
      <rnf-field
        class="max-w-[480px] pb-3"
        hideLabel
        [label]="'Filter ' + label()">
        <input
          rnfControl
          type="search"
          [placeholder]="'Filter ' + label()"
          [value]="filter()"
          (input)="filter.set($any($event.target).value)" />
      </rnf-field>
      <app-list-frame
        #frame
        class="min-h-0 flex-1"
        [drawer]="field() === 'albumartist'"
        [panel]="field() !== null"
        (opened)="open($event)">
        <rnf-grid
          class="min-h-0 min-w-0 flex-1"
          [list]="list"
          [rowClick]="frame.rowClick()"
          (rowFocus)="frame.show(itemOf($event?.row))"
          (rowActivate)="frame.activate(itemOf($event.row))"
          sortCycle="bi"
          [sort]="gridSort()"
          (sortChange)="onGridSort($event)">
          <rnf-grid-column id="value" header="Name" sortKey="name" sortable>
            <ng-template [rnfGridCell]="list" let-row>
              <a
                class="font-semibold text-fg hover:underline focus-visible:underline"
                data-testid="facet-link"
                [routerLink]="target(row.value)"
                >{{ row.value }}</a
              >
            </ng-template>
          </rnf-grid-column>
          <rnf-grid-column
            id="count"
            header="Tracks"
            sortKey="count"
            sortable
            align="end"
            width="96px">
            <ng-template [rnfGridCell]="list" let-row>
              <span data-testid="facet-count">{{ row.count | number }}</span>
            </ng-template>
          </rnf-grid-column>
          <ng-template rnfGridEmpty>
            <p data-testid="facet-empty">No {{ label() }} match</p>
          </ng-template>
        </rnf-grid>
      </app-list-frame>
    }
  `,
})
export class FacetView implements OnInit {
  /** The counted values to show. */
  readonly rows = input.required<readonly FacetRow[]>();
  /** `list` is a compact list of links; `table` is a sortable, filterable grid. */
  readonly variant = input.required<'list' | 'table'>();
  /** The field's plural label, used in the filter box and the empty text. */
  readonly label = input.required<string>();
  /** The drill-down URL for a value; needed only for links. */
  readonly link = input<(value: string) => string>(() => '');
  /** The API field of the values; null leaves the table without a panel. */
  readonly field = input<string | null>(null);
  /** `list` only: rows are buttons that emit `choose`, not links. */
  readonly choosable = input(false);
  /** `list` only: the chosen value, shown pressed. */
  readonly current = input<string | null>(null);
  /** `list` only: a filter box; the caller filters the rows. */
  readonly filterable = input(false);
  /** The value pressed. */
  readonly choose = output<string>();
  /** The filter box's text. */
  readonly filterChange = output<string>();

  protected readonly sort = signal<SortState>({ key: 'count', dir: 'desc' });
  protected readonly filter = signal('');
  protected readonly visible = computed(() => {
    const prefix = this.filter().trim().toLowerCase();
    return sortFacets(
      this.rows().filter((row) => row.value.toLowerCase().startsWith(prefix)),
      this.sort(),
    );
  });
  protected readonly searchable = computed(
    () => this.variant() === 'list' && this.filterable(),
  );
  /** The list's rows; as given when the caller filters or chooses them. */
  protected readonly listed = computed(() =>
    this.filterable() || this.choosable() ? this.rows() : this.visible(),
  );
  protected readonly gridSort = computed((): GridSortState[] => [
    { key: this.sort().key, direction: this.sort().dir },
  ]);
  protected list!: WindowedList<FacetRow, string>;
  private readonly injector = inject(Injector);
  private readonly router = inject(Router);

  constructor() {
    effect(() => {
      this.visible();
      untracked(() => this.list?.reload());
    });
  }

  ngOnInit(): void {
    const comparators = { name: () => 0, count: () => 0 };
    this.list = createWindowedList(fromArray(this.visible, { comparators }), {
      rowId: (r: FacetRow) => r.value,
      pageSize: 100000,
      sort: [{ key: 'count', direction: 'desc' }],
      injector: this.injector,
    });
  }

  protected onFilter(text: string): void {
    this.filter.set(text);
    this.filterChange.emit(text);
  }

  /** Parsed, so the already-encoded `link` URL is not encoded a second time. */
  protected target(value: string) {
    return this.router.parseUrl(this.link()(value));
  }

  /** The frame's target for a row; without a panel its field is never read. */
  protected itemOf(row: FacetRow): ItemTarget;
  protected itemOf(row: FacetRow | undefined): ItemTarget | null;
  protected itemOf(row: FacetRow | undefined): ItemTarget | null {
    if (!row) return null;
    return this.field() === 'albumartist'
      ? { kind: 'artist', name: row.value }
      : { kind: 'facet', field: this.field() ?? '', value: row.value };
  }

  protected open(item: ItemTarget): void {
    if (item.kind !== 'facet' && item.kind !== 'artist') return;
    const value = item.kind === 'artist' ? item.name : item.value;
    void this.router.navigateByUrl(this.target(value));
  }

  protected onGridSort(sorts: readonly GridSortState[] | undefined): void {
    const key = sorts?.[0]?.key;
    if (key === 'name' || key === 'count') {
      this.sort.update((s) => toggleSort(s, key));
    }
  }
}
