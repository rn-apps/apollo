import { DialogRef } from '@angular/cdk/dialog';
import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  signal,
} from '@angular/core';
import { problemMessage, problemOf } from '@rn-forge/ng/core';
import {
  RnfButton,
  RnfControl,
  RnfField,
  RnfModal,
  RnfModalActions,
  RnfModalTitle,
} from '@rn-forge/ng-tailwind';
import { jobsCreate } from '../../api/client';
import {
  JobProgress,
  JobSnapshot,
} from '../../domain/job-progress/job-progress';

/** Takes one URL, queues its download and shows the job's progress. */
@Component({
  selector: 'app-download-dialog',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    JobProgress,
    RnfButton,
    RnfControl,
    RnfField,
    RnfModal,
    RnfModalActions,
    RnfModalTitle,
  ],
  template: `
    <rnf-modal>
      <h2 rnfModalTitle>Download to inbox</h2>
      <p>
        Downloading audio may violate a service's terms. You are responsible for
        rights to the content.
      </p>
      @if (job(); as job) {
        <app-job-progress
          variant="row"
          [job]="job"
          [link]="'/jobs/' + job.id"
          (click)="followed($event)" />
      } @else {
        <form id="download-form" (submit)="queue($event)">
          <rnf-field label="URL" [error]="error()">
            <input
              rnfControl
              type="url"
              class="w-full"
              placeholder="https://…"
              [value]="url()"
              [readOnly]="submitting()"
              (input)="edit($any($event.target).value)" />
          </rnf-field>
        </form>
      }
      <div rnfModalActions class="flex gap-2">
        @if (job()) {
          <button type="button" rnfButton (click)="ref.close()">Close</button>
        } @else {
          <button type="button" rnfButton (click)="ref.close()">Cancel</button>
          <button
            type="submit"
            form="download-form"
            rnfButton
            variant="primary"
            [disabled]="blank() || submitting()">
            Queue download
          </button>
        }
      </div>
    </rnf-modal>
  `,
})
export class DownloadDialog {
  protected readonly ref = inject<DialogRef<void>>(DialogRef);

  protected readonly url = signal('');
  protected readonly blank = computed(() => this.url().trim() === '');
  protected readonly submitting = signal(false);
  protected readonly error = signal<string | null>(null);
  /** The queued job as it starts; live state takes it from there. */
  protected readonly job = signal<JobSnapshot | null>(null);

  protected edit(url: string): void {
    this.url.set(url);
    this.error.set(null);
  }

  protected async queue(event: Event): Promise<void> {
    event.preventDefault();
    if (this.blank() || this.submitting()) return;
    this.submitting.set(true);
    this.error.set(null);
    try {
      const { data } = await jobsCreate({
        body: { type: 'download', payload: { url: this.url().trim() } },
        throwOnError: true,
      });
      this.job.set({
        id: data.jobId,
        type: 'download',
        state: 'pending',
        progress: 0,
        progressNote: null,
        error: null,
      });
    } catch (error) {
      this.error.set(
        problemOf<{ errors?: { detail: string }[] }>(error)?.errors?.[0]
          ?.detail ?? problemMessage(error),
      );
    } finally {
      this.submitting.set(false);
    }
  }

  /** Leaving for the job's page closes the dialog. */
  protected followed(event: Event): void {
    if ((event.target as Element).closest('a')) this.ref.close();
  }
}
