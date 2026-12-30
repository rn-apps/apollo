import {
  ChangeDetectionStrategy,
  Component,
  computed,
  effect,
  inject,
  input,
  output,
  untracked,
} from '@angular/core';
import type { JobState } from '../../api/client';
import { TERMINAL_STATES } from '../../core/live/frames';
import { LiveState } from '../../core/live/live-state';
import { BulkAdapter, BulkOperation } from '../bulk-edit/bulk';
import { BulkForm } from '../bulk-edit/bulk-form';
import { JobProgress, JobSnapshot } from '../job-progress/job-progress';
import { ALBUM_FIELDS, AlbumItem } from './album-adapter';

/** An album's tags form, with the progress of the save's job below it. */
@Component({
  selector: 'app-album-form',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [BulkForm, JobProgress],
  template: `
    <fieldset class="contents" [disabled]="running() || locked()">
      <app-bulk-form
        [targets]="album().tracks"
        [adapter]="adapter()"
        [fields]="fields"
        (operations)="operations.emit($event)" />
    </fieldset>
    @if (snapshot(); as snapshot) {
      <app-job-progress variant="full" [job]="snapshot" />
    }
  `,
})
export class AlbumForm {
  private readonly live = inject(LiveState);

  readonly album = input.required<AlbumItem>();
  readonly adapter = input.required<BulkAdapter>();
  /** The save's job, or null. */
  readonly job = input.required<string | null>();
  /** Disables the fields while other edits are unsaved. */
  readonly locked = input(false);
  /** The compiled operations, after every edit. */
  readonly operations = output<BulkOperation[]>();
  /** The job's final state, once per job. */
  readonly jobEnded = output<JobState>();

  protected readonly fields = ALBUM_FIELDS;
  protected readonly snapshot = computed((): JobSnapshot | null => {
    const id = this.job();
    return id === null
      ? null
      : {
          id,
          type: 'Edit album',
          state: 'pending',
          progress: 0,
          progressNote: null,
          error: null,
        };
  });
  private readonly finalState = computed((): JobState | null => {
    const id = this.job();
    const state = id === null ? null : this.live.lastFrames().get(id)?.state;
    return state && TERMINAL_STATES.has(state) ? state : null;
  });
  protected readonly running = computed(
    () => this.job() !== null && this.finalState() === null,
  );
  private reported: string | null = null;

  constructor() {
    effect(() => {
      const id = this.job();
      const state = this.finalState();
      if (id === null || state === null || this.reported === id) return;
      this.reported = id;
      untracked(() => this.jobEnded.emit(state));
    });
  }
}
