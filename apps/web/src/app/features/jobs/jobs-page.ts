import {
  ChangeDetectionStrategy,
  Component,
  computed,
  effect,
  inject,
  signal,
} from '@angular/core';
import { Router } from '@angular/router';
import {
  RnfButton,
  RnfEmptyState,
  RnfGrid,
  RnfGridCell,
  RnfGridColumn,
  RnfGridEmpty,
  RnfStateHeading,
  RnfStatusBadge,
} from '@rn-forge/ng-tailwind';
import { createWindowedList } from '@rn-forge/ng/data';
import {
  jobsList,
  pauseCreate,
  resumeCreate,
  type JobOut,
  type WorkerOut,
} from '../../api/client';
import { fromCursorPages } from '../../core/cursor-source';
import { RelativePipe } from '../../core/format';
import { LiveState } from '../../core/live/live-state';
import { JobProgress } from '../../domain/job-progress/job-progress';
import { ScanAction } from '../../domain/scan/scan-action';
import { PageHero } from '../../shell/page-hero';

/** Jobs requested per page. */
export const JOBS_PAGE_SIZE = 50;

/** The jobs list, worker control and the scan action. */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    JobProgress,
    PageHero,
    RelativePipe,
    RnfButton,
    RnfEmptyState,
    RnfGrid,
    RnfGridCell,
    RnfGridColumn,
    RnfGridEmpty,
    RnfStateHeading,
    RnfStatusBadge,
    ScanAction,
  ],
  selector: 'app-jobs-page',
  host: { class: 'flex h-full min-h-0 flex-col' },
  template: `
    <app-page-hero title="Jobs">
      <span heroMeta>Scans, imports, edits and promotions, newest first</span>
      <div heroActions class="flex flex-wrap items-center gap-3">
        <app-scan-action [busy]="scanBusy()" (submitted)="list.reload()" />
        @if (workerBadge(); as badge) {
          <rnf-status-badge
            data-testid="worker-state"
            [label]="badge.label"
            [tone]="badge.tone" />
        }
        @if (worker(); as w) {
          @if (w.state === 'running') {
            <button
              type="button"
              rnfButton
              data-testid="worker-pause"
              (click)="pause()">
              Pause
            </button>
          } @else {
            <button
              type="button"
              rnfButton
              data-testid="worker-resume"
              (click)="resume()">
              Resume
            </button>
          }
        }
      </div>
    </app-page-hero>
    <div class="flex min-h-0 flex-1 flex-col px-4 py-4 md:px-8 md:py-5">
      <rnf-grid
        [list]="list"
        class="min-h-0 flex-1"
        rowClick="activate"
        (rowActivate)="open($event.row)">
        <rnf-grid-column id="job" header="Job" width="1fr">
          <ng-template [rnfGridCell]="list" let-row>
            <app-job-progress
              class="min-w-0"
              variant="row"
              [job]="row"
              [link]="'/jobs/' + row.id" />
          </ng-template>
        </rnf-grid-column>
        <rnf-grid-column id="createdAt" header="Created" width="120px">
          <ng-template [rnfGridCell]="list" let-row>
            {{ row.createdAt | relative }}
          </ng-template>
        </rnf-grid-column>
        <ng-template rnfGridEmpty>
          <rnf-empty-state>
            <h2 rnfStateHeading data-testid="jobs-empty">No jobs yet</h2>
          </rnf-empty-state>
        </ng-template>
      </rnf-grid>
    </div>
  `,
})
export class JobsPage {
  private readonly live = inject(LiveState);
  private readonly router = inject(Router);
  private readonly loaded = signal(false);
  private readonly seen = new Set<string>();

  protected readonly list = createWindowedList(
    fromCursorPages<JobOut>((r) =>
      jobsList({
        query: { pageToken: r.pageToken, pageSize: r.pageSize },
        throwOnError: true,
      }).then(({ data }) => {
        this.loaded.set(true);
        return data;
      }),
    ),
    { rowId: (job: JobOut) => job.id, pageSize: JOBS_PAGE_SIZE },
  );

  protected readonly worker = signal<WorkerOut | null>(null);
  protected readonly workerBadge = computed(() => {
    const worker = this.worker();
    if (!worker) return null;
    if (worker.state === 'held')
      return { label: `${worker.held} held`, tone: 'info' } as const;
    if (worker.state === 'paused')
      return { label: 'Paused', tone: 'warning' } as const;
    const running = [...this.live.jobs().values()].filter(
      (j) => j.state === 'running',
    ).length;
    if (running === 0) return { label: 'Idle', tone: 'neutral' } as const;
    const noun = running === 1 ? 'job' : 'jobs';
    return { label: `Running ${running} ${noun}`, tone: 'success' } as const;
  });

  /** A scan among the loaded rows, with the live frames over them. */
  protected readonly scanBusy = computed(() => {
    const frames = this.live.lastFrames();
    return this.list.rows().some((row) => {
      if (row.type !== 'scan') return false;
      const state = (frames.get(row.id) ?? row).state;
      return state === 'pending' || state === 'running';
    });
  });

  constructor() {
    effect(() => {
      const status = this.live.status();
      if (status) this.worker.set(status.worker);
    });
    effect(() => {
      const frames = this.live.lastFrames();
      if (!this.loaded() || this.list.loading()) return;
      const rows = this.list.rows();
      const listed = new Set(rows.map((row) => row.id));
      const newest = rows.reduce(
        (at, row) => Math.max(at, Date.parse(row.createdAt)),
        -Infinity,
      );
      for (const frame of frames.values()) {
        if (listed.has(frame.id) || this.seen.has(frame.id)) continue;
        if (Date.parse(frame.createdAt) <= newest) continue;
        this.seen.add(frame.id);
        this.list.reload();
        return;
      }
    });
  }

  protected open(job: JobOut): void {
    void this.router.navigate(['/jobs', job.id]);
  }

  protected async pause(): Promise<void> {
    this.worker.set((await pauseCreate({ throwOnError: true })).data);
  }

  protected async resume(): Promise<void> {
    this.worker.set((await resumeCreate({ throwOnError: true })).data);
  }
}
