import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
} from '@angular/core';
import { LiveState } from '../../core/live/live-state';
import { JobProgress } from './job-progress';

/** The job the app is busy with, as a compact `JobProgress`; nothing when idle. */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [JobProgress],
  selector: 'app-active-job',
  template: `
    @if (job(); as job) {
      <app-job-progress variant="compact" [job]="job" />
    }
  `,
})
export class ActiveJob {
  private readonly live = inject(LiveState);

  protected readonly job = computed(() => {
    const jobs = [...this.live.jobs().values()];
    return (
      jobs.find((j) => j.state === 'running') ??
      jobs.find((j) => j.state === 'pending')
    );
  });
}
