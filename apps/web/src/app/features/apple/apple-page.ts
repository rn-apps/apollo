import { DatePipe, DecimalPipe } from '@angular/common';
import {
  ChangeDetectionStrategy,
  Component,
  effect,
  inject,
  input,
  signal,
  untracked,
  viewChild,
  OnInit,
} from '@angular/core';
import {
  RnfButton,
  RnfEmptyState,
  RnfGrid,
  RnfGridCell,
  RnfGridColumn,
  RnfGridEmpty,
  RnfGridError,
  RnfModals,
  RnfSegmentedControl,
  RnfStateBlock,
  RnfStateHeading,
  RnfToasts,
} from '@rn-forge/ng-tailwind';
import { injectInvalidation, problemMessage } from '@rn-forge/ng/core';
import { createWindowedList, SortState } from '@rn-forge/ng/data';
import {
  appleImportPlaylists,
  appleImportStats,
  appleReconcileGet,
  appleStatsList,
  appleStatusGet,
  jobsGet,
  type AppleStatOut,
  type AppleStatsListData,
  type AppleStatusOut,
  type JobSubmitted,
  type PlanOut,
  type ReconcileOut,
} from '../../api/client';
import { fromCursorPages } from '../../core/cursor-source';
import { MISSING } from '../../core/format';
import { TERMINAL_STATES } from '../../core/live/frames';
import type { ApolloKey } from '../../core/live/invalidation-keys';
import { LiveState } from '../../core/live/live-state';
import { DryRunFlow } from '../../domain/dry-run/dry-run-flow';
import { JobDialog, JobDialogData } from '../../domain/dry-run/job-dialog';
import { toPlan } from '../../domain/media/plan';
import { PageCard } from '../../shell/page-card';
import { PageHero } from '../../shell/page-hero';

/** Statistics rows requested per page. */
const STATS_PAGE_SIZE = 100;

/** The paths shown for each side of a reconciliation. */
const PATH_LIMIT = 25;

type View = 'played' | 'loved';
type StatsSort = NonNullable<AppleStatsListData['query']>['sort'];

const DEFAULT_SORT: Record<View, readonly SortState[]> = {
  played: [{ key: 'playCount', direction: 'desc' }],
  loved: [{ key: 'rating', direction: 'desc' }],
};

/** The result of an `apple_sync` job. */
interface PlaylistImport {
  batchId: string;
  imported: number;
  unmatched: number;
}

const onOff = (value: boolean | null) => {
  if (value === null) return 'Unknown';
  return value ? 'On' : 'Off';
};

/** The imported statistics: the most played or most loved tracks. */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    DatePipe,
    DecimalPipe,
    RnfEmptyState,
    RnfGrid,
    RnfGridCell,
    RnfGridColumn,
    RnfGridEmpty,
    RnfGridError,
    RnfSegmentedControl,
    RnfStateBlock,
    RnfStateHeading,
  ],
  selector: 'app-apple-stats',
  host: { class: 'flex flex-col gap-3' },
  template: `
    <h2 class="text-xl font-semibold">Imported statistics</h2>
    <rnf-segmented-control
      class="self-start"
      label="View"
      [options]="views"
      [value]="view()"
      (valueChange)="choose($event)" />
    <rnf-grid class="h-[480px]" sortCycle="bi" [list]="list">
      <rnf-grid-column id="title" header="Track" width="1fr">
        <ng-template [rnfGridCell]="list" let-row>
          <span class="min-w-0 truncate" [title]="row.title">{{
            row.title
          }}</span>
        </ng-template>
      </rnf-grid-column>
      <rnf-grid-column
        id="playCount"
        header="Plays"
        width="96px"
        align="end"
        [sortable]="true">
        <ng-template [rnfGridCell]="list" let-row>
          {{ row.playCount | number }}
        </ng-template>
      </rnf-grid-column>
      <rnf-grid-column
        id="rating"
        header="Rating"
        width="96px"
        align="end"
        [sortable]="true">
        <ng-template [rnfGridCell]="list" let-row>
          {{ row.loved ? '♥ ' : '' }}{{ row.rating ?? missing }}
        </ng-template>
      </rnf-grid-column>
      <rnf-grid-column
        id="skipCount"
        header="Skips"
        width="96px"
        align="end"
        [sortable]="true">
        <ng-template [rnfGridCell]="list" let-row>
          {{ row.skipCount | number }}
        </ng-template>
      </rnf-grid-column>
      <rnf-grid-column
        id="lastPlayed"
        header="Last played"
        width="128px"
        [sortable]="true">
        <ng-template [rnfGridCell]="list" let-row>
          {{ (row.lastPlayed | date: 'mediumDate') ?? missing }}
        </ng-template>
      </rnf-grid-column>
      <ng-template rnfGridEmpty>
        <rnf-empty-state>
          <h3 rnfStateHeading>No tracks here</h3>
        </rnf-empty-state>
      </ng-template>
      <ng-template rnfGridError let-error>
        <rnf-state-block tone="danger" live="assertive">
          <h3 rnfStateHeading>Could not load</h3>
          <p>{{ message(error) }}</p>
        </rnf-state-block>
      </ng-template>
    </rnf-grid>
    <p class="text-xs text-muted">
      Source: Music.app export · imported
      {{ importedAt() | date: 'mediumDate' }}
    </p>
  `,
})
export class AppleStats {
  readonly importedAt = input.required<string>();

  protected readonly missing = MISSING;
  protected readonly message = problemMessage;
  protected readonly views = [
    { value: 'played', label: 'Most played' },
    { value: 'loved', label: 'Most loved' },
  ];
  protected readonly view = signal<View>('played');

  readonly list = createWindowedList(
    fromCursorPages<AppleStatOut>((r) => {
      const view = untracked(this.view);
      const sort = r.sort[0] ?? DEFAULT_SORT[view][0];
      return appleStatsList({
        query: {
          view,
          sort: sort.key as StatsSort,
          descending: sort.direction === 'desc',
          pageSize: r.pageSize,
          pageToken: r.pageToken,
        },
        throwOnError: true,
      }).then(({ data }) => data);
    }),
    {
      rowId: (row: AppleStatOut) => row.path,
      pageSize: STATS_PAGE_SIZE,
      sort: DEFAULT_SORT.played,
    },
  );

  protected choose(view: string): void {
    this.view.set(view as View);
    this.list.setSort(DEFAULT_SORT[view as View]);
  }
}

/** Apple Music: the export's state, its import, reconciliation and statistics. */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    AppleStats,
    DatePipe,
    DecimalPipe,
    PageCard,
    PageHero,
    RnfButton,
    RnfStateBlock,
    RnfStateHeading,
  ],
  selector: 'app-apple-page',
  host: { class: 'flex h-full min-h-0 flex-col' },
  template: `
    <app-page-hero title="Apple Music">
      <span heroMeta
        >Statistics and playlists come in from a Music.app export; playlists go
        out only when you press Send to Music.app on a playlist.</span
      >
      <div heroActions>
        <button
          type="button"
          rnfButton
          variant="primary"
          [disabled]="busy()"
          (click)="importStats()">
          Import statistics
        </button>
        <button
          type="button"
          rnfButton
          [disabled]="busy()"
          (click)="importPlaylists()">
          Import playlists
        </button>
        <button type="button" rnfButton [disabled]="busy()" (click)="compare()">
          Reconcile paths
        </button>
      </div>
    </app-page-hero>
    <div class="min-h-0 flex-1 overflow-auto px-4 py-4 md:px-8 md:py-5">
      <div class="flex flex-col gap-8">
        @if (error() !== null) {
          <rnf-state-block tone="danger" live="assertive">
            <h2 rnfStateHeading>Could not load the status</h2>
            <p>{{ message(error()) }}</p>
          </rnf-state-block>
        }
        @if (status(); as s) {
          <app-page-card heading="Status" [level]="2">
            <dl class="grid gap-x-6 gap-y-4 px-4 pb-4 text-sm sm:grid-cols-3">
              <div>
                <dt class="text-xs text-muted">Music.app running</dt>
                <dd>{{ s.musicRunning ? 'Yes' : 'No' }}</dd>
              </div>
              <div>
                <dt class="text-xs text-muted">iCloud Sync Library</dt>
                <dd>{{ onOff(s.icloudSyncLibrary) }}</dd>
              </div>
              <div>
                <dt class="text-xs text-muted">Relocation mode</dt>
                <dd>{{ s.relocationMode }}</dd>
              </div>
              <div>
                <dt class="text-xs text-muted">XML export</dt>
                <dd class="break-all">
                  {{ xmlExport(s) }}
                </dd>
              </div>
              <div>
                <dt class="text-xs text-muted">Statistics imported</dt>
                <dd>
                  {{ (s.statsImportedAt | date: 'mediumDate') ?? 'never' }}
                </dd>
              </div>
              <div>
                <dt class="text-xs text-muted">Tracks in export</dt>
                <dd>{{ s.statsTrackCount | number }}</dd>
              </div>
            </dl>
          </app-page-card>
          @if (!s.xmlPath) {
            <section class="flex flex-col gap-2">
              <h2 class="font-semibold">No Music.app export configured</h2>
              <p class="text-sm text-muted">
                Importing asks Music.app for a fresh export instead; macOS asks
                for Automation permission the first time. Set
                APOLLO_MUSIC_XML_PATH to a Music.app “Export Library…” file only
                if you would rather work from your own copy.
              </p>
            </section>
          }
        }
        @if (reconciliation(); as r) {
          <section class="flex flex-col gap-3">
            <h2 class="text-xl font-semibold">Reconciliation</h2>
            <p class="text-sm">
              {{ r.matched | number }} matched ·
              {{ r.missingFromMusicCount | number }} only in apollo ·
              {{ r.missingFromApolloCount | number }} only in Music.app
            </p>
            @for (side of sides(r); track side.heading) {
              <div>
                <h3 class="font-semibold">{{ side.heading }}</h3>
                <ul class="break-all font-mono text-xs">
                  @for (path of side.paths; track path) {
                    <li>{{ path }}</li>
                  }
                </ul>
              </div>
            }
          </section>
        }
        @if (status()?.statsImportedAt; as importedAt) {
          <app-apple-stats [importedAt]="importedAt" />
        }
      </div>
    </div>
  `,
})
export class ApplePage implements OnInit {
  private readonly live = inject(LiveState);
  private readonly modals = inject(RnfModals);
  private readonly toasts = inject(RnfToasts);
  private readonly flow = inject(DryRunFlow);
  private readonly invalidation = injectInvalidation<ApolloKey>();
  private readonly stats = viewChild(AppleStats);

  protected readonly message = problemMessage;
  protected readonly onOff = onOff;
  protected readonly status = signal<AppleStatusOut | null>(null);
  protected readonly error = signal<unknown>(null);
  protected readonly reconciliation = signal<ReconcileOut | null>(null);
  protected readonly busy = signal(false);
  /** The queued import whose end the page is waiting for. */
  private readonly job = signal<string | null>(null);
  private readonly playlistJob = signal<string | null>(null);

  ngOnInit(): void {
    void this.loadStatus();
  }

  constructor() {
    effect(() => {
      const id = this.job();
      if (id === null) return;
      const state = this.live.lastFrames().get(id)?.state;
      if (state === undefined || !TERMINAL_STATES.has(state)) return;
      this.job.set(null);
      if (state === 'succeeded') {
        untracked(() => {
          void this.loadStatus();
          this.stats()?.list.reload();
        });
      }
    });
    effect(() => {
      const id = this.playlistJob();
      if (id === null) return;
      const state = this.live.lastFrames().get(id)?.state;
      if (state === undefined || !TERMINAL_STATES.has(state)) return;
      this.playlistJob.set(null);
      if (state === 'succeeded') {
        untracked(() => void this.reportPlaylists(id));
      }
    });
  }

  protected async importPlaylists(): Promise<void> {
    await this.run(async () => {
      const result = await this.flow.run({
        title: 'Import playlists',
        preview: async () => {
          const { data } = await appleImportPlaylists({
            body: { dryRun: true },
            throwOnError: true,
          });
          return toPlan(data as PlanOut);
        },
        apply: async (planToken) => {
          const { data } = await appleImportPlaylists({
            body: { dryRun: false, planToken },
            throwOnError: true,
          });
          return { jobId: (data as JobSubmitted).jobId };
        },
      });
      if (result && 'jobId' in result) this.playlistJob.set(result.jobId);
    });
  }

  protected async importStats(): Promise<void> {
    await this.run(async () => {
      const { data } = await appleImportStats({
        body: {},
        throwOnError: true,
      });
      this.job.set(data.jobId);
      this.modals.open<JobDialog, JobDialogData>(JobDialog, {
        size: 'dialog',
        data: { title: 'Import statistics', jobId: data.jobId },
      });
    });
  }

  protected async compare(): Promise<void> {
    await this.run(async () => {
      const { data } = await appleReconcileGet({ throwOnError: true });
      this.reconciliation.set(data);
    });
  }

  protected xmlExport({ xmlPath, xmlAvailable }: AppleStatusOut): string {
    if (!xmlPath) return 'not configured';
    return xmlAvailable ? xmlPath : `${xmlPath} (missing)`;
  }

  protected sides(r: ReconcileOut) {
    return [
      {
        heading: 'Indexed by apollo, absent from Music.app',
        paths: r.missingFromMusic.slice(0, PATH_LIMIT),
      },
      {
        heading: 'In Music.app, not indexed by apollo',
        paths: r.missingFromApollo.slice(0, PATH_LIMIT),
      },
    ];
  }

  private async reportPlaylists(jobId: string): Promise<void> {
    try {
      const { data } = await jobsGet({
        path: { job_id: jobId },
        throwOnError: true,
      });
      const result = data.result as PlaylistImport | null;
      if (!result) return;
      this.invalidation.invalidate('playlists', 'audit');
      this.toasts.show({
        message: `Imported ${result.imported} playlists · ${result.unmatched} tracks unmatched`,
        tone: 'success',
        action: {
          label: 'Undo',
          run: () =>
            void this.flow
              .undo(result.batchId)
              .catch((error: unknown) => this.fail(error)),
        },
      });
    } catch (error) {
      this.fail(error);
    }
  }

  private fail(error: unknown): void {
    this.toasts.show({ message: problemMessage(error), tone: 'danger' });
  }

  private async run(request: () => Promise<void>): Promise<void> {
    this.busy.set(true);
    try {
      await request();
    } catch (error) {
      this.fail(error);
    } finally {
      this.busy.set(false);
    }
  }

  private async loadStatus(): Promise<void> {
    try {
      const { data } = await appleStatusGet({ throwOnError: true });
      this.status.set(data);
      this.error.set(null);
    } catch (error) {
      this.error.set(error);
    }
  }
}
