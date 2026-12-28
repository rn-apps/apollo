import {
  ChangeDetectionStrategy,
  Component,
  computed,
  effect,
  inject,
  Injector,
  input,
  OnInit,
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
    @if (rows().length === 0) {
      <p data-testid="facet-empty">No {{ label() }} indexed</p>
    } @else if (variant() === 'list') {
      <ul>
        @for (row of visible(); track row.value) {
          <li>
            <a data-testid="facet-link" [routerLink]="target(row.value)">{{
              row.value
            }}</a>
            <span data-testid="facet-count">{{ row.count }}</span>
          </li>
        }
      </ul>
    } @else {
      <rnf-field class="pb-3" [label]="'Filter ' + label()">
        <input
          rnfControl
          type="search"
          [value]="filter()"
          (input)="filter.set($any($event.target).value)" />
      </rnf-field>
      <app-list-frame
        #frame
        class="min-h-0 flex-1"
        [drawer]="false"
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
                class="hover:underline focus-visible:underline"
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
              <span data-testid="facet-count">{{ row.count }}</span>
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
  /** The drill-down URL for a value. */
  readonly link = input.required<(value: string) => string>();
  /** The API field of the values; null leaves the table without a panel. */
  readonly field = input<string | null>(null);

  protected readonly sort = signal<SortState>({ key: 'count', dir: 'desc' });
  protected readonly filter = signal('');
  protected readonly visible = computed(() => {
    const prefix = this.filter().trim().toLowerCase();
    return sortFacets(
      this.rows().filter((row) => row.value.toLowerCase().startsWith(prefix)),
      this.sort(),
    );
  });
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

  /** Parsed, so the already-encoded `link` URL is not encoded a second time. */
  protected target(value: string) {
    return this.router.parseUrl(this.link()(value));
  }

  /** The frame's target for a row; without a panel its field is never read. */
  protected itemOf(row: FacetRow): ItemTarget;
  protected itemOf(row: FacetRow | undefined): ItemTarget | null;
  protected itemOf(row: FacetRow | undefined): ItemTarget | null {
    return row
      ? { kind: 'facet', field: this.field() ?? '', value: row.value }
      : null;
  }

  protected open(item: ItemTarget): void {
    if (item.kind !== 'facet') return;
    void this.router.navigateByUrl(this.target(item.value));
  }

  protected onGridSort(sorts: readonly GridSortState[] | undefined): void {
    const key = sorts?.[0]?.key;
    if (key === 'name' || key === 'count') {
      this.sort.update((s) => toggleSort(s, key));
    }
  }
}
