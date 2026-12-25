import { JsonPipe } from '@angular/common';
import {
  ChangeDetectionStrategy,
  Component,
  computed,
  effect,
  inject,
  signal,
} from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute } from '@angular/router';
import { RnfStateBlock, RnfStateHeading } from '@rn-forge/ng-tailwind';
import { problemMessage } from '@rn-forge/ng/core';
import { map } from 'rxjs';
import { jobsGet, type JobDetail } from '../../api/client';
import { RelativePipe } from '../../core/format';
import { JobProgress } from '../../domain/job-progress/job-progress';
import { PageHero } from '../../shell/page-hero';

/** One job: live progress, its result and its log, oldest line first. */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    JobProgress,
    JsonPipe,
    PageHero,
    RelativePipe,
    RnfStateBlock,
    RnfStateHeading,
  ],
  selector: 'app-job-detail-page',
  host: { class: 'flex h-full min-h-0 flex-col' },
  template: `
    <app-page-hero [title]="label()" [context]="{ jobLabel: label() }" />
    <div class="flex flex-col gap-4 px-4 py-4 md:px-8 md:py-5">
      @if (detail(); as d) {
        <app-job-progress variant="full" [job]="d" />
        @if (d.result !== null && d.result !== undefined) {
          <pre data-testid="job-result">{{ d.result | json }}</pre>
        }
        @if (d.log.length > 0) {
          <ol data-testid="job-log">
            @for (line of d.log; track $index) {
              <li data-testid="job-log-line">
                {{ line.ts | relative }} {{ line.level }} {{ line.message }}
              </li>
            }
          </ol>
        } @else {
          <p data-testid="job-log-empty">No log lines</p>
        }
      }
      @if (error() !== null) {
        <rnf-state-block tone="danger" live="assertive">
          <h2 rnfStateHeading>Could not load job</h2>
          <p data-testid="job-error">{{ message(error()) }}</p>
        </rnf-state-block>
      }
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
