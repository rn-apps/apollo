import { inject, Injectable, InjectionToken } from '@angular/core';
import { hasProblemType, problemMessage } from '@rn-forge/ng/core';
import { RnfModals, RnfToasts } from '@rn-forge/ng-tailwind';
import { firstValueFrom } from 'rxjs';
import { ApplyResult, Plan } from '../media/media';
import { DryRunDialog, DryRunDialogData } from './dry-run-dialog';
import { JobDialog, JobDialogData } from './job-dialog';

export type { ApplyResult } from '../media/media';

export interface DryRunRequest {
  title: string;
  preview: () => Promise<Plan>;
  apply: (token: string) => Promise<ApplyResult>;
  /** Whether a job result opens the job dialog (default); false when the caller shows the job. */
  showJob?: boolean;
}

/** Undoes one audit batch through the dry-run flow. */
export interface UndoAdapter {
  /** The plan that would reverse the batch. */
  preview(batchId: string): Promise<Plan>;
  /** Applies a reversal plan by its token. */
  apply(token: string): Promise<ApplyResult>;
}

/** The undo adapter; when nothing provides it, the result toast offers no Undo. */
export const UNDO_ADAPTER = new InjectionToken<UndoAdapter>('UNDO_ADAPTER');

const STALE_NOTICE =
  'The library changed since the preview. Review the new plan.';

/** Preview, confirm and apply one mutation (ADR-0009). */
@Injectable({ providedIn: 'root' })
export class DryRunFlow {
  private readonly modals = inject(RnfModals);
  private readonly toasts = inject(RnfToasts);
  private readonly undoAdapter = inject(UNDO_ADAPTER, { optional: true });

  /** Resolves with the apply's result, or null when cancelled or nothing changes. */
  run(request: DryRunRequest): Promise<ApplyResult | null> {
    return this.execute(request, true);
  }

  private async execute(
    request: DryRunRequest,
    offerUndo: boolean,
  ): Promise<ApplyResult | null> {
    let plan = await request.preview();
    let notice: string | undefined;
    for (let retried = false; ; retried = true) {
      if (!(await this.confirm(request.title, plan, notice))) return null;
      try {
        const result = await request.apply(plan.token);
        this.report(request, result, offerUndo);
        return result;
      } catch (error) {
        if (retried || !hasProblemType(error, '/problems/plan-stale')) {
          throw error;
        }
        plan = await request.preview();
        notice = STALE_NOTICE;
      }
    }
  }

  private report(
    { title, showJob = true }: DryRunRequest,
    result: ApplyResult,
    offerUndo: boolean,
  ): void {
    if ('jobId' in result) {
      if (!showJob) return;
      this.modals.open<JobDialog, JobDialogData>(JobDialog, {
        size: 'dialog',
        data: { title, jobId: result.jobId },
      });
      return;
    }
    const adapter = this.undoAdapter;
    if (!offerUndo) {
      this.toasts.show({ message: 'Changes undone', tone: 'success' });
    } else {
      this.toasts.show({
        message: 'Changes applied',
        tone: 'success',
        action: adapter
          ? {
              label: 'Undo',
              run: () =>
                void this.undo(result.batchId).catch((error: unknown) =>
                  this.toasts.show({
                    message: problemMessage(error),
                    tone: 'danger',
                  }),
                ),
            }
          : undefined,
      });
    }
  }

  /** Previews, confirms and applies the reversal of one batch; does nothing without an adapter. */
  undo(batchId: string): Promise<unknown> {
    const adapter = this.undoAdapter;
    if (!adapter) return Promise.resolve(null);
    return this.execute(
      {
        title: 'Undo',
        preview: () => adapter.preview(batchId),
        apply: (token) => adapter.apply(token),
      },
      false,
    );
  }

  private async confirm(
    title: string,
    plan: Plan,
    notice?: string,
  ): Promise<boolean> {
    const ref = this.modals.open<DryRunDialog, DryRunDialogData, boolean>(
      DryRunDialog,
      { size: 'dialog', data: { title, plan, notice } },
    );
    return (await firstValueFrom(ref.closed, { defaultValue: false })) === true;
  }
}
