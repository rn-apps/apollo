import { DIALOG_DATA, DialogRef } from '@angular/cdk/dialog';
import {
  ChangeDetectionStrategy,
  Component,
  computed,
  effect,
  inject,
  Injector,
  signal,
  untracked,
} from '@angular/core';
import { takeUntilDestroyed, toObservable } from '@angular/core/rxjs-interop';
import { RouterLink } from '@angular/router';
import {
  RnfButton,
  RnfEmptyState,
  RnfGrid,
  RnfGridCell,
  RnfGridColumn,
  RnfGridEmpty,
  RnfModal,
  RnfModalActions,
  RnfModals,
  RnfModalTitle,
  RnfStateHeading,
  RnfToasts,
} from '@rn-forge/ng-tailwind';
import { injectInvalidation, problemMessage } from '@rn-forge/ng/core';
import { createWindowedList, GridColumnState } from '@rn-forge/ng/data';
import { linkedQueryParam } from 'ngxtension/linked-query-param';
import { skip } from 'rxjs';
import { auditBatchesList, type AuditBatchOut } from '../../api/client';
import { fromCursorPages } from '../../core/cursor-source';
import { RelativePipe } from '../../core/format';
import type { ApolloKey } from '../../core/live/invalidation-keys';
import { Viewport } from '../../core/viewport';
import { DryRunFlow } from '../../domain/dry-run/dry-run-flow';
import { PageHero } from '../../shell/page-hero';
import { BatchEntries } from './batch-entries';
import { opsSummary } from './op-label';

const PAGE_SIZE = 50;

/** Below 820 px the counts give their width to what changed. */
const PHONE_COLUMNS: GridColumnState[] = [
  { id: 'createdAt', visible: true, width: '96px' },
  { id: 'change', visible: true, width: '1fr' },
  { id: 'entryCount', visible: false, width: '80px' },
  { id: 'undoneCount', visible: false, width: '120px' },
  { id: 'undo', visible: true, width: '80px' },
];

/** One batch's entries in a dialog, for screens with no room for the panel. */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [BatchEntries, RnfButton, RnfModal, RnfModalActions, RnfModalTitle],
  selector: 'app-batch-entries-dialog',
  template: `
    <rnf-modal>
      <h2 rnfModalTitle>Changes</h2>
      <app-batch-entries [batch]="data" />
      <div rnfModalActions class="flex gap-2">
        <button type="button" rnfButton (click)="ref.close()">Close</button>
      </div>
    </rnf-modal>
  `,
})
export class BatchEntriesDialog {
  protected readonly data = inject<AuditBatchOut>(DIALOG_DATA);
  protected readonly ref = inject<DialogRef<void>>(DialogRef);
}

/** Every audit batch, its entries, and undo; `?job=` narrows to one job. */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    BatchEntries,
    PageHero,
    RelativePipe,
    RouterLink,
    RnfButton,
    RnfEmptyState,
    RnfGrid,
    RnfGridCell,
    RnfGridColumn,
    RnfGridEmpty,
    RnfStateHeading,
  ],
  selector: 'app-history-page',
  host: { class: 'flex h-full min-h-0 flex-col' },
  template: `
    <app-page-hero title="History">
      <span heroMeta>{{
        job() ? 'Changes made by one job' : 'Changes apollo made, newest first'
      }}</span>
      <div heroActions>
        @if (job()) {
          <button type="button" rnfButton (click)="job.set(null)">
            Show all changes
          </button>
        }
      </div>
    </app-page-hero>
    <div class="flex min-h-0 flex-1 gap-4 px-4 py-4 md:px-8 md:py-5">
      <rnf-grid
        [list]="list()"
        [columnState]="phone() ? phoneColumns : undefined"
        class="min-h-0 min-w-0 flex-1"
        [rowClick]="full() ? 'focus' : 'activate'"
        (rowFocus)="selected.set($event?.row ?? null)"
        (rowActivate)="activate($event.row)">
        <rnf-grid-column id="createdAt" header="When" width="120px">
          <ng-template [rnfGridCell]="list()" let-row>
            <span [title]="row.createdAt">{{ row.createdAt | relative }}</span>
          </ng-template>
        </rnf-grid-column>
        <rnf-grid-column id="change" header="Change" width="1fr">
          <ng-template [rnfGridCell]="list()" let-row>
            <span class="flex min-w-0 flex-wrap items-center gap-x-3">
              <span>{{ summary(row.ops) }}</span>
              @if (row.job) {
                <a
                  class="underline underline-offset-4"
                  [routerLink]="['/jobs', row.job.id]"
                  (click)="$event.stopPropagation()"
                  >{{ row.job.type }}</a
                >
              } @else {
                <span class="text-muted">Direct change</span>
              }
            </span>
          </ng-template>
        </rnf-grid-column>
        <rnf-grid-column id="entryCount" header="Entries" width="80px">
          <ng-template [rnfGridCell]="list()" let-row>
            {{ row.entryCount }}
          </ng-template>
        </rnf-grid-column>
        <rnf-grid-column id="undoneCount" header="Undone" width="120px">
          <ng-template [rnfGridCell]="list()" let-row>
            {{ row.undoneCount }}
            @if (row.failedCount) {
              · {{ row.failedCount }} failed
            }
          </ng-template>
        </rnf-grid-column>
        <rnf-grid-column id="undo" header="" width="100px">
          <ng-template [rnfGridCell]="list()" let-row>
            <button
              type="button"
              rnfButton
              [disabled]="row.undoableCount === 0"
              (click)="$event.stopPropagation(); undo(row.batchId)">
              Undo
            </button>
          </ng-template>
        </rnf-grid-column>
        <ng-template rnfGridEmpty>
          <rnf-empty-state>
            <h2 rnfStateHeading>No changes yet</h2>
          </rnf-empty-state>
        </ng-template>
      </rnf-grid>
      @if (full()) {
        <aside
          class="w-96 flex-none overflow-y-auto rounded border border-border bg-surface-1 p-3 [scrollbar-width:thin]">
          @if (selected(); as batch) {
            <app-batch-entries [batch]="batch" />
          } @else {
            <p class="text-muted">Select a change to see its entries</p>
          }
        </aside>
      }
    </div>
  `,
})
export class HistoryPage {
  private readonly injector = inject(Injector);
  private readonly modals = inject(RnfModals);
  private readonly toasts = inject(RnfToasts);
  private readonly flow = inject(DryRunFlow);
  private readonly layout = inject(Viewport).layout;

  protected readonly job = linkedQueryParam('job');
  protected readonly full = computed(() => this.layout() === 'full');
  protected readonly phone = computed(() => this.layout() === 'tabs');
  protected readonly phoneColumns = PHONE_COLUMNS;
  protected readonly selected = signal<AuditBatchOut | null>(null);
  protected readonly summary = opsSummary;

  /** The job the current list was built for. */
  private listed = this.job();
  protected readonly list = signal(this.createList(this.listed));

  constructor() {
    effect(() => {
      const job = this.job();
      if (job === this.listed) return;
      this.listed = job;
      untracked(() => {
        this.selected.set(null);
        this.list.set(this.createList(job));
      });
    });
    const invalidation = injectInvalidation<ApolloKey>();
    toObservable(computed(() => invalidation.version('audit')))
      .pipe(skip(1), takeUntilDestroyed())
      .subscribe(() => this.list().reload());
  }

  protected activate(batch: AuditBatchOut): void {
    if (this.full()) return;
    this.modals.open<BatchEntriesDialog, AuditBatchOut>(BatchEntriesDialog, {
      size: 'dialog',
      data: batch,
    });
  }

  protected undo(batchId: string): void {
    void this.flow.undo(batchId).catch((error: unknown) =>
      this.toasts.show({
        message: problemMessage(error),
        tone: 'danger',
      }),
    );
  }

  private createList(job: string | null) {
    return createWindowedList(
      fromCursorPages<AuditBatchOut>((r) =>
        auditBatchesList({
          query: {
            jobId: job ?? undefined,
            pageToken: r.pageToken,
            pageSize: r.pageSize,
          },
          throwOnError: true,
        }).then(({ data }) => data),
      ),
      {
        rowId: (batch: AuditBatchOut) => batch.batchId,
        pageSize: PAGE_SIZE,
        injector: this.injector,
      },
    );
  }
}
