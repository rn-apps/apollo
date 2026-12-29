import { DecimalPipe, NgTemplateOutlet } from '@angular/common';
import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
} from '@angular/core';
import { RouterLink } from '@angular/router';
import {
  RnfButton,
  RnfPopover,
  RnfPopoverTrigger,
} from '@rn-forge/ng-tailwind';
import { resumeCreate } from '../api/client';
import { LiveState } from '../core/live/live-state';
import { Viewport } from '../core/viewport';
import { JobProgress } from '../domain/job-progress/job-progress';
import { BeetsCredit } from './beets-credit';

const DOTS = {
  neutral: 'bg-neutral',
  warning: 'bg-warning',
  danger: 'bg-danger',
  info: 'bg-info',
  success: 'bg-success',
} as const;

/**
 * The shell's one status: a dot (with two lines of text in the `full` layout)
 * that opens a card with the details, and Resume for a held or paused worker.
 */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    BeetsCredit,
    DecimalPipe,
    JobProgress,
    NgTemplateOutlet,
    RnfButton,
    RnfPopover,
    RnfPopoverTrigger,
    RouterLink,
  ],
  selector: 'app-status-cell',
  host: { class: 'flex items-center gap-3' },
  template: `
    <button
      type="button"
      [rnfPopoverTriggerFor]="card"
      [class]="
        full()
          ? 'flex cursor-pointer items-center gap-3 rounded-md text-left'
          : 'grid size-11 cursor-pointer place-items-center rounded-md'
      "
      [attr.aria-label]="'Status: ' + health().first + ', ' + second()">
      <span
        aria-hidden="true"
        [class]="'size-2 flex-none rounded-full ' + health().dot"></span>
      @if (full()) {
        <span data-testid="status-text" class="block">
          <span class="block font-semibold">{{ health().first }}</span>
          <span class="block text-[11px] text-subtle">{{ second() }}</span>
        </span>
      }
    </button>
    @if (full()) {
      @if (job(); as job) {
        <app-job-progress variant="compact" [job]="job" />
      }
      <ng-container [ngTemplateOutlet]="resumeButton" />
    }

    <ng-template #resumeButton>
      @if (workerText()) {
        <button type="button" rnfButton (click)="resume()">Resume</button>
      }
    </ng-template>

    <ng-template #card let-close="close">
      <rnf-popover label="Status">
        <div class="flex min-w-56 flex-col items-start gap-3 text-xs">
          <a
            data-testid="card-health"
            routerLink="/settings"
            class="flex items-center gap-2 font-semibold hover:underline"
            (click)="close()">
            <span
              aria-hidden="true"
              [class]="'size-2 flex-none rounded-full ' + health().dot"></span>
            {{ health().first }}
          </a>
          <div data-testid="card-jobs" class="flex items-center gap-3">
            <a
              routerLink="/jobs"
              class="flex items-center gap-3 hover:underline"
              (click)="close()">
              @if (job(); as job) {
                <app-job-progress variant="compact" [job]="job" />
              } @else {
                <span>No active jobs</span>
              }
              @if (workerText(); as text) {
                <span>{{ text }}</span>
              }
            </a>
            <ng-container [ngTemplateOutlet]="resumeButton" />
          </div>
          @if (tracks() !== null) {
            <a
              data-testid="card-tracks"
              routerLink="/library"
              class="hover:underline"
              (click)="close()"
              >{{ tracks() | number }}
              {{ tracks() === 1 ? 'track' : 'tracks' }}</a
            >
          }
          @if (errors(); as count) {
            <a
              data-testid="card-errors"
              routerLink="/settings"
              class="hover:underline"
              (click)="close()"
              >{{ count | number }} {{ count === 1 ? 'error' : 'errors' }}</a
            >
          }
          @if (version(); as version) {
            <span data-testid="card-version" class="text-subtle"
              >apollo {{ version }}</span
            >
          }
          <app-beets-credit />
        </div>
      </rnf-popover>
    </ng-template>
  `,
})
export class StatusCell {
  private readonly live = inject(LiveState);
  private readonly viewport = inject(Viewport);

  protected readonly full = computed(() => this.viewport.layout() === 'full');
  protected readonly job = computed(() => {
    const jobs = [...this.live.jobs().values()];
    return (
      jobs.find((j) => j.state === 'running') ??
      jobs.find((j) => j.state === 'pending')
    );
  });
  /** Empty unless the worker is held or paused. */
  protected readonly workerText = computed(() => {
    const worker = this.live.status()?.worker;
    if (worker?.state === 'held') return `${worker.held} held`;
    return worker?.state === 'paused' ? 'Paused' : '';
  });
  /** The first line and its dot: the first case that holds wins. */
  protected readonly health = computed(() => {
    const show = (first: string, tone: keyof typeof DOTS) => ({
      first,
      dot: DOTS[tone],
    });
    const connection = this.live.connection();
    if (connection === 'closed') return show('Offline', 'danger');
    if (connection === 'reconnecting') return show('Reconnecting…', 'warning');
    const status = this.live.status();
    if (status === null) return show('Checking…', 'neutral');
    if (status.health === 'error') return show('Error', 'danger');
    if (status.health === 'degraded') return show('Degraded', 'warning');
    if (this.workerText()) return show('Healthy', 'warning');
    return show('Healthy', this.job() ? 'info' : 'success');
  });
  protected readonly second = computed(() => {
    const job = this.job();
    return (
      this.workerText() ||
      (job
        ? job.state === 'running'
          ? 'Job running'
          : 'Job pending'
        : 'No active jobs')
    );
  });
  protected readonly tracks = computed(
    () => this.live.status()?.tracks ?? null,
  );
  protected readonly errors = computed(() => this.live.status()?.errors);
  protected readonly version = computed(() => this.live.status()?.version);

  protected async resume(): Promise<void> {
    await resumeCreate({ throwOnError: true });
  }
}
