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

interface UrlRow {
  id: number;
  url: string;
  error: string | null;
}

/** Takes a list of URLs, queues one download each and shows the jobs' progress. */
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
      <p>Playlist URLs download every entry, up to 200.</p>
      <div class="max-h-[60vh] overflow-auto p-1">
        @if (rows().length) {
          <form id="download-form" (submit)="queue($event)">
            @for (row of rows(); track row.id; let i = $index) {
              <div class="flex items-center gap-2">
                <rnf-field
                  class="min-w-0 flex-1"
                  [label]="'URL ' + (i + 1)"
                  [error]="row.error">
                  <input
                    rnfControl
                    type="url"
                    class="w-full"
                    placeholder="https://…"
                    [value]="row.url"
                    [readOnly]="submitting()"
                    (input)="edit(row.id, $any($event.target).value)" />
                </rnf-field>
                @if (rows().length > 1) {
                  <button
                    type="button"
                    rnfButton
                    [attr.aria-label]="'Remove URL ' + (i + 1)"
                    [disabled]="submitting()"
                    (click)="remove(row.id)">
                    −
                  </button>
                }
              </div>
            }
            <button
              type="button"
              rnfButton
              [disabled]="submitting()"
              (click)="add()">
              + Add URL
            </button>
          </form>
        }
        @if (queued().length) {
          <ul>
            @for (job of queued(); track job.id) {
              <li>
                <app-job-progress
                  variant="row"
                  [job]="job"
                  [link]="'/jobs/' + job.id"
                  (click)="followed($event)" />
              </li>
            }
          </ul>
        }
      </div>
      <div rnfModalActions class="flex gap-2">
        <button type="button" rnfButton (click)="ref.close()">
          {{ queued().length ? 'Close' : 'Cancel' }}
        </button>
        @if (rows().length) {
          <button
            type="submit"
            form="download-form"
            rnfButton
            variant="primary"
            [disabled]="blank() || submitting()">
            Queue downloads
          </button>
        }
      </div>
    </rnf-modal>
  `,
})
export class DownloadDialog {
  protected readonly ref = inject<DialogRef<void>>(DialogRef);

  private nextId = 0;

  protected readonly rows = signal<UrlRow[]>([this.blankRow()]);
  protected readonly blank = computed(() =>
    this.rows().every((row) => row.url.trim() === ''),
  );
  protected readonly submitting = signal(false);
  /** The queued jobs as they start; live state takes them from there. */
  protected readonly queued = signal<JobSnapshot[]>([]);

  protected add(): void {
    this.rows.update((rows) => [...rows, this.blankRow()]);
  }

  protected remove(id: number): void {
    this.rows.update((rows) => rows.filter((row) => row.id !== id));
  }

  protected edit(id: number, url: string): void {
    this.patch(id, { url, error: null });
  }

  protected async queue(event: Event): Promise<void> {
    event.preventDefault();
    if (this.blank() || this.submitting()) return;
    this.submitting.set(true);
    // One at a time, so the jobs queue in the order of the fields.
    for (const { id, url } of this.rows()) {
      if (url.trim() === '') continue;
      this.patch(id, { error: null });
      try {
        const { data } = await jobsCreate({
          body: { type: 'download', payload: { url: url.trim() } },
          throwOnError: true,
        });
        this.queued.update((jobs) => [
          ...jobs,
          {
            id: data.jobId,
            type: 'download',
            state: 'pending',
            progress: 0,
            progressNote: null,
            error: null,
          },
        ]);
        this.remove(id);
      } catch (error) {
        this.patch(id, {
          error:
            problemOf<{ errors?: { detail: string }[] }>(error)?.errors?.[0]
              ?.detail ?? problemMessage(error),
        });
      }
    }
    this.rows.update((rows) => rows.filter((row) => row.url.trim() !== ''));
    if (!this.rows().length && !this.queued().length) this.add();
    this.submitting.set(false);
  }

  private blankRow(): UrlRow {
    return { id: this.nextId++, url: '', error: null };
  }

  private patch(id: number, change: Partial<UrlRow>): void {
    this.rows.update((rows) =>
      rows.map((row) => (row.id === id ? { ...row, ...change } : row)),
    );
  }

  /** Leaving for the job's page closes the dialog. */
  protected followed(event: Event): void {
    if ((event.target as Element).closest('a')) this.ref.close();
  }
}
