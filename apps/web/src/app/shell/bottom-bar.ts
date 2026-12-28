import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
} from '@angular/core';
import { RnfButton } from '@rn-forge/ng-tailwind';
import { resumeCreate } from '../api/client';
import { LiveState } from '../core/live/live-state';
import { Viewport } from '../core/viewport';
import { JobProgress } from '../domain/job-progress/job-progress';
import { PlayerBar } from '../domain/player/player-bar';

const DOTS = {
  warning: 'bg-warning',
  danger: 'bg-danger',
  info: 'bg-info',
  success: 'bg-success',
} as const;

/** What the bar's status shows; without a first line, the job stands in. */
interface Status {
  tone: keyof typeof DOTS;
  first?: string;
  second?: string;
}

/**
 * The shell's bottom bar, a card with a gutter around it: the player at the
 * start; a status dot with the connection's and the worker's state, the active
 * job and a Resume action after it; the credit to beets at the end, from 1280 px. In the `tabs` layout the end is the dot alone. Mounting it opens the
 * event stream.
 */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [JobProgress, PlayerBar, RnfButton],
  selector: 'app-bottom-bar',
  host: { class: 'block flex-none p-2' },
  template: `
    <footer
      data-testid="bottom-bar"
      class="flex items-center gap-3 rounded-lg border border-border bg-surface-1 px-3 text-xs"
      [class]="narrow() ? 'h-[46px]' : 'h-[54px]'">
      <app-player-bar />
      <div
        data-testid="bar-status"
        class="ml-auto flex flex-none items-center gap-3">
        <span
          data-testid="status-dot"
          [class]="'size-2 flex-none rounded-full ' + dot()"
          [attr.aria-hidden]="narrow() ? null : 'true'"
          [attr.role]="narrow() ? 'img' : null"
          [attr.aria-label]="
            narrow() ? (status().first ?? 'Job running') : null
          "></span>
        @if (!narrow()) {
          @if (status().first; as first) {
            <div data-testid="status-text">
              <div class="font-semibold">{{ first }}</div>
              <div class="text-[11px] text-subtle">{{ status().second }}</div>
            </div>
          }
          @if (job(); as job) {
            <app-job-progress variant="compact" [job]="job" />
          }
          @if (canResume()) {
            <button type="button" rnfButton (click)="resume()">Resume</button>
          }
        }
      </div>
      @if (!narrow()) {
        <a
          href="https://beets.io"
          target="_blank"
          rel="noreferrer"
          class="hidden flex-none font-data text-[10px] text-subtle hover:text-accent xl:block"
          >tag index powered by
          <strong class="font-semibold text-muted">beets</strong></a
        >
      }
    </footer>
  `,
})
export class BottomBar {
  private readonly live = inject(LiveState);
  private readonly viewport = inject(Viewport);

  protected readonly narrow = computed(() => this.viewport.layout() === 'tabs');
  protected readonly job = computed(() => {
    const jobs = [...this.live.jobs().values()];
    return (
      jobs.find((j) => j.state === 'running') ??
      jobs.find((j) => j.state === 'pending')
    );
  });
  private readonly worker = computed(() => this.live.status()?.worker);
  private readonly workerText = computed(() => {
    const worker = this.worker();
    if (worker?.state === 'held') return `${worker.held} held`;
    return worker?.state === 'paused' ? 'Paused' : '';
  });
  protected readonly canResume = computed(() => this.workerText() !== '');
  protected readonly status = computed<Status>(() => {
    const connection = this.live.connection();
    const worker = this.workerText();
    if (connection === 'reconnecting') {
      return { tone: 'warning', first: 'Reconnecting…', second: worker };
    }
    if (connection === 'closed') {
      return { tone: 'danger', first: 'Offline', second: worker };
    }
    const idle = this.job() ? '' : 'No active jobs';
    if (worker) return { tone: 'warning', first: worker, second: idle };
    if (this.job()) return { tone: 'info' };
    return { tone: 'success', first: 'Ready', second: idle };
  });
  protected readonly dot = computed(() => DOTS[this.status().tone]);

  protected async resume(): Promise<void> {
    await resumeCreate({ throwOnError: true });
  }
}
