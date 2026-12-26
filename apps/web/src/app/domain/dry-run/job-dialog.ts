import { DIALOG_DATA, DialogRef } from '@angular/cdk/dialog';
import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import {
  RnfButton,
  RnfModal,
  RnfModalActions,
  RnfModalTitle,
} from '@rn-forge/ng-tailwind';
import { JobProgress, JobSnapshot } from '../job-progress/job-progress';

/** What the job dialog is opened with. */
export interface JobDialogData {
  title: string;
  jobId: string;
}

/** Shows the progress of the job an apply started. */
@Component({
  selector: 'app-job-dialog',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [JobProgress, RnfButton, RnfModal, RnfModalActions, RnfModalTitle],
  template: `
    <rnf-modal>
      <h2 rnfModalTitle>{{ data.title }}</h2>
      <app-job-progress variant="full" [job]="job" />
      <div rnfModalActions class="flex gap-2">
        <button type="button" rnfButton (click)="ref.close()">Close</button>
      </div>
    </rnf-modal>
  `,
})
export class JobDialog {
  protected readonly data = inject<JobDialogData>(DIALOG_DATA);
  protected readonly ref = inject<DialogRef<void>>(DialogRef);
  protected readonly job: JobSnapshot = {
    id: this.data.jobId,
    type: this.data.title,
    state: 'pending',
    progress: 0,
    progressNote: null,
    error: null,
  };
}
