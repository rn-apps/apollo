import { DatePipe, NgTemplateOutlet } from '@angular/common';
import {
  ChangeDetectionStrategy,
  Component,
  computed,
  effect,
  inject,
  signal,
  untracked,
} from '@angular/core';
import { Router, RouterLink } from '@angular/router';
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
import { createWindowedList, GridColumnState } from '@rn-forge/ng/data';
import {
  jobsGet,
  jobsList,
  pauseCreate,
  resumeCreate,
  type JobOut,
  type WorkerOut,
} from '../../api/client';
import { fromCursorPages } from '../../core/cursor-source';
import { elapsed, MISSING, RelativePipe } from '../../core/format';
import { TERMINAL_STATES } from '../../core/live/frames';
import { LiveState } from '../../core/live/live-state';
import { Viewport } from '../../core/viewport';
import {
  JOB_TONES,
  JobProgress,
  JobSnapshot,
} from '../../domain/job-progress/job-progress';
import { ScanAction } from '../../domain/scan/scan-action';
import { PageHero } from '../../shell/page-hero';
import { outcome } from './job-result';

/** Jobs requested per page. */
export const JOBS_PAGE_SIZE = 50;

/** Below 820 px only Job and Created show. */
const PHONE_COLUMNS: GridColumnState[] = [
  { id: 'job', visible: true, width: '1fr' },
  { id: 'status', visible: false, width: '110px' },
  { id: 'progress', visible: false, width: '1fr' },
  { id: 'outcome', visible: false, width: '1fr' },
  { id: 'createdAt', visible: true, width: '120px' },
  { id: 'startedAt', visible: false, width: '110px' },
  { id: 'took', visible: false, width: '90px' },
];

/** What a row's cells read: the live frame, else the row. */
type JobCells = JobSnapshot &
  Pick<JobOut, 'createdAt' | 'startedAt' | 'finishedAt'>;

/** The jobs list, worker control and the scan action. */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    DatePipe,
    JobProgress,
    NgTemplateOutlet,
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
    RouterLink,
    ScanAction,
  ],
  selector: 'app-jobs-page',
  host: { class: 'flex h-full min-h-0 flex-col' },
  template: `
    <app-page-hero title="Jobs">
      <span heroMeta>Scans, imports, edits and promotions, newest first</span>
      <div heroActions>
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
        [columnState]="phone() ? phoneColumns : undefined"
        class="min-h-0 flex-1"
        rowClick="activate"
        (rowActivate)="open($event.row)">
        <rnf-grid-column id="job" header="Job" width="150px">
          <ng-template [rnfGridCell]="list" let-row>
            @if (phone()) {
              <app-job-progress
                class="min-w-0"
                variant="row"
                [job]="row"
                [link]="'/jobs/' + row.id" />
            } @else {
              <a
                data-testid="job-link"
                class="min-w-0 truncate hover:underline focus-visible:underline"
                [routerLink]="['/jobs', row.id]"
                >{{ row.type }}</a
              >
            }
          </ng-template>
        </rnf-grid-column>
        <rnf-grid-column id="status" header="Status" width="110px">
          <ng-template [rnfGridCell]="list" let-row>
            @let job = current(row);
            <rnf-status-badge [label]="job.state" [tone]="tones[job.state]" />
          </ng-template>
        </rnf-grid-column>
        <rnf-grid-column id="progress" header="Progress" width="1fr">
          <ng-template [rnfGridCell]="list" let-row>
            <app-job-progress
              class="min-w-0 flex-1"
              variant="bar"
              [job]="row" />
          </ng-template>
        </rnf-grid-column>
        <rnf-grid-column id="outcome" header="Outcome" width="1fr">
          <ng-template [rnfGridCell]="list" let-row>
            @let line = outcome(ended().get(row.id) ?? row);
            <span class="min-w-0 truncate" [title]="line">{{ line }}</span>
          </ng-template>
        </rnf-grid-column>
        <rnf-grid-column
          id="createdAt"
          [header]="phone() ? 'Created' : 'Queued'"
          width="110px">
          <ng-template [rnfGridCell]="list" let-row>
            <ng-container
              *ngTemplateOutlet="
                time;
                context: { $implicit: current(row).createdAt }
              " />
          </ng-template>
        </rnf-grid-column>
        <rnf-grid-column id="startedAt" header="Started" width="110px">
          <ng-template [rnfGridCell]="list" let-row>
            <ng-container
              *ngTemplateOutlet="
                time;
                context: { $implicit: current(row).startedAt }
              " />
          </ng-template>
        </rnf-grid-column>
        <rnf-grid-column id="took" header="Took" width="90px">
          <ng-template [rnfGridCell]="list" let-row>
            {{ took(current(row)) }}
          </ng-template>
        </rnf-grid-column>
        <ng-template rnfGridEmpty>
          <rnf-empty-state>
            <h2 rnfStateHeading data-testid="jobs-empty">No jobs yet</h2>
          </rnf-empty-state>
        </ng-template>
      </rnf-grid>
    </div>
    <ng-template #time let-at>
      @if (at) {
        <span [title]="at | date: 'medium'">{{ at | relative }}</span>
      } @else {
        {{ missing }}
      }
    </ng-template>
  `,
})
export class JobsPage {
  private readonly live = inject(LiveState);
  private readonly router = inject(Router);
  private readonly loaded = signal(false);
  private readonly seen = new Set<string>();
  private readonly layout = inject(Viewport).layout;
  /** The ids whose ended job has been asked for. */
  private readonly requested = new Set<string>();

  protected readonly phone = computed(() => this.layout() === 'tabs');
  protected readonly phoneColumns = PHONE_COLUMNS;
  protected readonly missing = MISSING;
  protected readonly tones = JOB_TONES;
  protected readonly outcome = outcome;
  /** Listed jobs that ended after their row was loaded, by id. */
  protected readonly ended = signal<ReadonlyMap<string, JobOut>>(new Map());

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
    effect(() => {
      const frames = this.live.lastFrames();
      for (const row of this.list.rows()) {
        const state = frames.get(row.id)?.state;
        if (TERMINAL_STATES.has(row.state) || this.requested.has(row.id)) {
          continue;
        }
        if (!state || !TERMINAL_STATES.has(state)) continue;
        this.requested.add(row.id);
        untracked(() => this.loadEnded(row.id));
      }
    });
  }

  protected current(job: JobOut): JobCells {
    return this.live.lastFrames().get(job.id) ?? job;
  }

  protected took({ startedAt, finishedAt }: JobCells): string {
    if (!startedAt || !finishedAt) return MISSING;
    return elapsed((Date.parse(finishedAt) - Date.parse(startedAt)) / 1000);
  }

  /** The result only the job itself carries; a failure leaves the row's. */
  private loadEnded(id: string): void {
    jobsGet({ path: { job_id: id }, throwOnError: true }).then(
      ({ data }) => this.ended.update((jobs) => new Map(jobs).set(id, data)),
      () => undefined,
    );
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
