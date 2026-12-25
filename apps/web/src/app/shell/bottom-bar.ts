import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
} from '@angular/core';
import { RnfButton, RnfStatusBadge } from '@rn-forge/ng-tailwind';
import { resumeCreate } from '../api/client';
import { LiveState } from '../core/live/live-state';
import { JobProgress } from '../domain/job-progress/job-progress';
import { PlayerBar } from '../domain/player/player-bar';

const CONNECTION = {
  open: { label: 'Connected', tone: 'success' },
  reconnecting: { label: 'Reconnecting…', tone: 'warning' },
  closed: { label: 'Offline', tone: 'danger' },
} as const;

/**
 * The shell's bottom bar: the player at the start; connection state, the active
 * job and the worker's state with a Resume action at the end. Mounting it opens
 * the event stream.
 */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [JobProgress, PlayerBar, RnfButton, RnfStatusBadge],
  selector: 'app-bottom-bar',
  template: `
    <footer
      data-testid="bottom-bar"
      class="flex flex-wrap items-center gap-3 border-t border-border bg-surface-1 px-3 py-1 text-xs">
      <app-player-bar />
      <div class="ml-auto flex items-center gap-3">
        <rnf-status-badge
          [label]="connection().label"
          [tone]="connection().tone" />
        @if (job(); as job) {
          <app-job-progress variant="compact" [job]="job" />
        }
        @if (workerText(); as text) {
          <span>{{ text }}</span>
        }
        @if (canResume()) {
          <button type="button" rnfButton (click)="resume()">Resume</button>
        }
      </div>
    </footer>
  `,
})
export class BottomBar {
  private readonly live = inject(LiveState);

  protected readonly connection = computed(
    () => CONNECTION[this.live.connection()],
  );
  protected readonly job = computed(() => {
    const jobs = [...this.live.jobs().values()];
    return (
      jobs.find((j) => j.state === 'running') ??
      jobs.find((j) => j.state === 'pending')
    );
  });
  private readonly worker = computed(() => this.live.status()?.worker);
  protected readonly workerText = computed(() => {
    const worker = this.worker();
    if (worker?.state === 'held') return `${worker.held} held`;
    return worker?.state === 'paused' ? 'Paused' : '';
  });
  protected readonly canResume = computed(() => this.workerText() !== '');

  protected async resume(): Promise<void> {
    await resumeCreate({ throwOnError: true });
  }
}
