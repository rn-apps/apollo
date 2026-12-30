import { DatePipe } from '@angular/common';
import {
  ChangeDetectionStrategy,
  Component,
  computed,
  effect,
  inject,
  signal,
} from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute, RouterLink } from '@angular/router';
import {
  RnfButton,
  RnfStateBlock,
  RnfStateHeading,
} from '@rn-forge/ng-tailwind';
import { problemMessage } from '@rn-forge/ng/core';
import { map } from 'rxjs';
import { jobsGet, type JobDetail } from '../../api/client';
import { elapsed, RelativePipe } from '../../core/format';
import {
  JOB_INVALIDATES,
  type ApolloKey,
} from '../../core/live/invalidation-keys';
import { LiveState } from '../../core/live/live-state';
import { JobProgress } from '../../domain/job-progress/job-progress';
import { PageCard } from '../../shell/page-card';
import { PageHero } from '../../shell/page-hero';
import { jobEntries } from './job-entries';
import { resultRows } from './job-result';

const LEVEL_CLASSES: Record<string, string> = {
  warning: 'text-warning',
  error: 'text-danger',
  critical: 'text-danger',
};

/** One job: live progress, its result and its log, oldest line first. */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    DatePipe,
    JobProgress,
    PageCard,
    PageHero,
    RelativePipe,
    RnfButton,
    RnfStateBlock,
    RnfStateHeading,
    RouterLink,
  ],
  selector: 'app-job-detail-page',
  host: { class: 'flex h-full min-h-0 flex-col' },
  template: `
    <app-page-hero [title]="label()" [context]="{ jobLabel: label() }">
      @if (current(); as c) {
        <span heroMeta data-testid="job-meta">
          Created {{ c.createdAt | relative }}{{ took() }}
        </span>
      }
      <div heroActions>
        @if (audited()) {
          <a rnfButton routerLink="/history" [queryParams]="{ job: id() }"
            >Changes</a
          >
        }
      </div>
    </app-page-hero>
    <div class="min-h-0 flex-1 overflow-auto px-4 py-4 md:px-8 md:py-5">
      <div class="flex flex-col gap-4">
        @if (detail(); as d) {
          <app-page-card heading="Progress" [level]="2">
            <app-job-progress
              class="block px-4 pb-4"
              variant="full"
              headless
              [job]="d" />
          </app-page-card>
          @if (failure(); as text) {
            <app-page-card
              heading="Error"
              tone="danger"
              data-testid="job-failure"
              [level]="2">
              <p class="px-4 pb-4">{{ text }}</p>
            </app-page-card>
          }
          @if (rows().length > 0) {
            <app-page-card heading="Result" [level]="2">
              <dl
                data-testid="job-result"
                class="grid grid-cols-[max-content_minmax(0,1fr)] gap-x-6 gap-y-2 px-4 pb-4">
                @for (row of rows(); track row.key) {
                  @if (row.json === null) {
                    <dt class="text-muted">{{ row.label }}</dt>
                    <dd>{{ row.text }}</dd>
                  } @else {
                    <dt class="col-span-full text-muted">{{ row.label }}</dt>
                    <dd class="col-span-full">
                      <pre class="overflow-x-auto">{{ row.json }}</pre>
                    </dd>
                  }
                }
              </dl>
            </app-page-card>
          }
          @if (entries().length > 0) {
            <app-page-card heading="Entries" [level]="2">
              <table class="apollo-table" data-testid="job-entries">
                <thead>
                  <tr>
                    <th scope="col">Title</th>
                    <th scope="col">State</th>
                    <th scope="col">File or error</th>
                  </tr>
                </thead>
                <tbody>
                  @for (entry of entries(); track $index) {
                    <tr>
                      <td class="wrap-anywhere">{{ entry.title }}</td>
                      <td [class.text-danger]="entry.state === 'failed'">
                        {{ entry.state === 'failed' ? 'Failed' : 'Succeeded' }}
                      </td>
                      <td class="wrap-anywhere">
                        {{ entry.path ?? entry.error }}
                      </td>
                    </tr>
                  }
                </tbody>
              </table>
            </app-page-card>
          }
          <app-page-card heading="Log" [level]="2">
            @if (d.log.length > 0) {
              <table class="apollo-table" data-testid="job-log">
                <thead>
                  <tr>
                    <th scope="col">Time</th>
                    <th scope="col">Level</th>
                    <th scope="col">Message</th>
                  </tr>
                </thead>
                <tbody>
                  @for (line of d.log; track $index) {
                    <tr data-testid="job-log-line">
                      <td>
                        <time
                          [attr.datetime]="line.ts"
                          [attr.title]="line.ts"
                          >{{ line.ts | date: 'HH:mm:ss' }}</time
                        >
                      </td>
                      <td [class]="levelClass(line.level)">{{ line.level }}</td>
                      <td>{{ line.message }}</td>
                    </tr>
                  }
                </tbody>
              </table>
            } @else {
              <p data-testid="job-log-empty" class="px-4 pb-4">No log lines</p>
            }
          </app-page-card>
        }
        @if (error() !== null) {
          <rnf-state-block tone="danger" live="assertive">
            <h2 rnfStateHeading>Could not load job</h2>
            <p data-testid="job-error">{{ message(error()) }}</p>
          </rnf-state-block>
        }
      </div>
    </div>
  `,
})
export class JobDetailPage {
  protected readonly id = toSignal(
    inject(ActivatedRoute).paramMap.pipe(map((p) => p.get('id') ?? '')),
    { requireSync: true },
  );
  protected readonly detail = signal<JobDetail | null>(null);
  protected readonly error = signal<unknown>(null);
  protected readonly message = problemMessage;
  protected readonly label = computed(() => this.detail()?.type ?? this.id());
  private readonly live = inject(LiveState);

  /** The job as the live stream last saw it; null until it has loaded. */
  protected readonly current = computed(() => {
    const detail = this.detail();
    return detail && (this.live.lastFrames().get(this.id()) ?? detail);
  });
  protected readonly took = computed(() => {
    const job = this.current();
    if (!job?.startedAt || !job.finishedAt) return '';
    const ms = Date.parse(job.finishedAt) - Date.parse(job.startedAt);
    return ` · took ${elapsed(ms / 1000)}`;
  });
  /** Whether this kind of job writes audit batches. */
  protected readonly audited = computed(() => {
    const type = this.detail()?.type as keyof typeof JOB_INVALIDATES;
    const keys: readonly ApolloKey[] = JOB_INVALIDATES[type] ?? [];
    return keys.includes('audit');
  });
  protected readonly failure = computed(() => {
    const job = this.current();
    return job?.state === 'failed' ? job.error : null;
  });
  protected readonly entries = computed(() => {
    const detail = this.detail();
    return detail ? jobEntries(detail.type, detail.result) : [];
  });
  protected readonly rows = computed(() => {
    const rows = resultRows(this.detail()?.result ?? {});
    // The entries have their own card.
    return this.entries().length > 0
      ? rows.filter((row) => row.key !== 'entries')
      : rows;
  });

  protected levelClass(level: string): string {
    return LEVEL_CLASSES[level.toLowerCase()] ?? '';
  }

  constructor() {
    effect(() => {
      const id = this.id();
      this.detail.set(null);
      this.error.set(null);
      jobsGet({ path: { job_id: id }, throwOnError: true }).then(
        ({ data }) => {
          if (this.id() === id) this.detail.set(data);
        },
        (error: unknown) => {
          if (this.id() === id) this.error.set(error);
        },
      );
    });
  }
}
