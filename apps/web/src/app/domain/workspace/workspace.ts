import {
  ChangeDetectionStrategy,
  Component,
  computed,
  effect,
  inject,
  Injector,
  input,
  OnInit,
  untracked,
} from '@angular/core';
import { RouterLink } from '@angular/router';
import { problemMessage } from '@rn-forge/ng/core';
import { createWindowedList, SortState, WindowedList } from '@rn-forge/ng/data';
import {
  RnfButton,
  RnfEmptyState,
  RnfGrid,
  RnfGridCell,
  RnfGridColumn,
  RnfGridEmpty,
  RnfGridError,
  RnfStateActions,
  RnfStateBlock,
  RnfStateHeading,
} from '@rn-forge/ng-tailwind';
import { fromCursorPages } from '../../core/cursor-source';
import { DurationPipe, MISSING } from '../../core/format';
import { urlState } from '../../core/url-state';
import { TagValue } from '../media/media';
import { encodeTarget } from '../media/target-codec';
import { COLUMN_SETS, ColumnSetName } from './columns';
import { MediaListSource, MediaRow } from './media-list';
import { fromBeetsSort, toBeetsSort } from './sort';

/** A link the empty state offers, such as where to fill the list. */
export interface WorkspaceEmptyLink {
  label: string;
  href: string;
}

/** Rows asked of the source per page. */
export const WORKSPACE_PAGE_SIZE = 100;

/** Lists media items over a source with a named column set; the URL owns `q` and `sort`. */
@Component({
  selector: 'app-workspace',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'block' },
  imports: [
    RnfGrid,
    RnfGridColumn,
    RnfGridCell,
    RnfGridEmpty,
    RnfGridError,
    RnfEmptyState,
    RnfStateHeading,
    RnfStateBlock,
    RnfStateActions,
    RnfButton,
    RouterLink,
    DurationPipe,
  ],
  template: `
    <rnf-grid
      class="block h-full"
      [list]="list"
      [sort]="sort()"
      (sortChange)="onSort($event)">
      @for (col of columnSet(); track col.id) {
        <rnf-grid-column
          [id]="col.id"
          [header]="col.header"
          [width]="col.width"
          [sortable]="col.sortable"
          [align]="col.align">
          <ng-template [rnfGridCell]="list" let-row>
            @let value = row.values[col.id];
            @if (value === null || value === undefined) {
              {{ missing }}
            } @else {
              @switch (col.cell) {
                @case ('duration') {
                  {{ number(value) | duration }}
                }
                @case ('list') {
                  {{ listText(value) }}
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
            {{ emptyText() }}
          </h2>
          @if (emptyLink(); as link) {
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
        <rnf-state-block tone="danger" live="assertive">
          <h2 rnfStateHeading>Could not load</h2>
          <p data-testid="workspace-error">{{ message(error) }}</p>
        </rnf-state-block>
      </ng-template>
    </rnf-grid>
  `,
})
export class Workspace implements OnInit {
  readonly source = input.required<MediaListSource>();
  readonly columns = input.required<ColumnSetName>();
  readonly baseQuery = input('');
  readonly emptyText = input('Nothing to show');
  readonly emptyLink = input<WorkspaceEmptyLink | null>(null);

  protected readonly missing = MISSING;
  protected readonly message = problemMessage;
  private readonly url = urlState();
  private readonly injector = inject(Injector);

  protected readonly columnSet = computed(() => COLUMN_SETS[this.columns()]);
  private readonly query = computed(() =>
    [this.baseQuery(), this.url.q() ?? '']
      .map((part) => part.trim())
      .filter((part) => part !== '')
      .join(' '),
  );
  protected readonly sort = computed(() => fromBeetsSort(this.url.sort()));
  protected list!: WindowedList<MediaRow, string>;

  constructor() {
    effect(() => {
      const q = this.query();
      if (!this.list) return;
      untracked(() => {
        if (q !== this.list.filter()['q']) this.list.setFilter({ q });
      });
    });
  }

  ngOnInit(): void {
    this.list = createWindowedList(
      fromCursorPages<MediaRow>((r) =>
        this.source().fetch(
          r.pageToken ?? null,
          r.pageSize,
          String(r.filter['q'] ?? ''),
          toBeetsSort(r.sort),
        ),
      ),
      {
        rowId: (row: MediaRow) => encodeTarget(row.target),
        pageSize: WORKSPACE_PAGE_SIZE,
        sort: this.sort(),
        filter: { q: this.query() },
        injector: this.injector,
      },
    );
  }

  protected onSort(sorts: readonly SortState[] | undefined): void {
    this.url.sort.set(toBeetsSort(sorts ?? []) || null);
  }

  protected number(value: TagValue): number | null {
    return typeof value === 'number' ? value : null;
  }

  protected listText(value: TagValue): string {
    return Array.isArray(value) ? value.join(', ') : String(value);
  }
}
