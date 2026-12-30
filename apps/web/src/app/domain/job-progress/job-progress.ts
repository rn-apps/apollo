import {
  booleanAttribute,
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  input,
} from '@angular/core';
import { RouterLink } from '@angular/router';
import {
  RnfButton,
  RnfProgressBar,
  RnfStatusBadge,
} from '@rn-forge/ng-tailwind';
import { cancelCreate, type JobState } from '../../api/client';
import { TERMINAL_STATES } from '../../core/live/frames';
import { LiveState } from '../../core/live/live-state';

/** What `JobProgress` needs of a job; `JobFrame` and the API's `JobOut` both fit. */
export interface JobSnapshot {
  id: string;
  type: string;
  state: JobState;
  progress: number;
  progressNote: string | null;
  error: string | null;
}

/** How much of a job `JobProgress` shows. */
export type JobProgressVariant = 'full' | 'row' | 'compact' | 'bar';

/** The status badge's tone for each job state. */
export const JOB_TONES = {
  pending: 'neutral',
  running: 'info',
  succeeded: 'success',
  failed: 'danger',
  cancelled: 'warning',
} as const satisfies Record<JobState, string>;

/**
 * One job: type, state badge, progress bar, message and cancel action. It
 * follows the live stream's last frame for the job, falling back to its input.
 */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RnfButton, RnfProgressBar, RnfStatusBadge, RouterLink],
  selector: 'app-job-progress',
  host: { '[attr.data-variant]': 'variant()' },
  template: `
    <div
      data-testid="job-progress"
      [class]="
        variant() === 'full' ? 'flex flex-col gap-2' : 'flex items-center gap-3'
      "
      [attr.data-variant]="variant()"
      [attr.data-state]="current().state">
      @if (bare() || variant() === 'bar') {
      } @else if (link(); as to) {
        <a
          data-testid="job-link"
          class="hover:underline focus-visible:underline"
          [routerLink]="to"
          >{{ current().type }}</a
        >
      } @else {
        <span>{{ current().type }}</span>
      }
      @if (variant() !== 'compact' && variant() !== 'bar') {
        <rnf-status-badge
          [class.self-start]="variant() === 'full'"
          [label]="current().state"
          [tone]="tone()" />
      }
      <rnf-progress-bar
        [class.w-16]="variant() === 'bar'"
        [class.flex-none]="variant() === 'bar'"
        [size]="variant() === 'full' ? 'md' : 'sm'"
        [value]="current().progress"
        [max]="100"
        [label]="current().type + ' progress'" />
      @if (message(); as text) {
        @if (variant() === 'row' || variant() === 'bar') {
          <span class="min-w-0 truncate" [title]="text">{{ text }}</span>
        } @else {
          <span>{{ text }}</span>
        }
      }
      @if (variant() !== 'compact' && !terminal()) {
        <button type="button" rnfButton (click)="cancel()">Cancel</button>
      }
    </div>
  `,
})
export class JobProgress {
  private readonly live = inject(LiveState);

  /** The job to show, as last known when the page loaded it. */
  readonly job = input.required<JobSnapshot>();

  /** How much to show. */
  readonly variant = input<JobProgressVariant>('row');

  /** Where the job's type links to; null shows it as text. */
  readonly link = input<string | null>(null);

  /** The host page shows the job's type and error itself (`full` only). */
  readonly headless = input(false, { transform: booleanAttribute });

  protected readonly bare = computed(
    () => this.headless() && this.variant() === 'full',
  );
  protected readonly current = computed<JobSnapshot>(
    () => this.live.lastFrames().get(this.job().id) ?? this.job(),
  );
  protected readonly tone = computed(() => JOB_TONES[this.current().state]);
  protected readonly terminal = computed(() =>
    TERMINAL_STATES.has(this.current().state),
  );
  protected readonly message = computed(() => {
    const job = this.current();
    // `bar` sits beside an outcome that shows the error.
    return job.state === 'failed' && !this.bare() && this.variant() !== 'bar'
      ? (job.error ?? job.progressNote)
      : job.progressNote;
  });

  protected async cancel(): Promise<void> {
    await cancelCreate({
      path: { job_id: this.current().id },
      throwOnError: true,
    });
  }
}
