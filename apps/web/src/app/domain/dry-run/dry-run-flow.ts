import { inject, Injectable, InjectionToken } from '@angular/core';
import { hasProblemType, problemMessage } from '@rn-forge/ng/core';
import { RnfModals, RnfToasts } from '@rn-forge/ng-tailwind';
import { firstValueFrom } from 'rxjs';
import { ApplyResult, Plan, PlanPick } from '../media/media';
import { encodeTarget } from '../media/target-codec';
import { DryRunDialog, DryRunDialogData } from './dry-run-dialog';
import { JobDialog, JobDialogData } from './job-dialog';

export type { ApplyResult } from '../media/media';

export interface DryRunRequest {
  title: string;
  preview: () => Promise<Plan>;
  apply: (token: string) => Promise<ApplyResult>;
  /** Shown with the first confirm. */
  notice?: string;
  /** Whether a job result opens the job dialog (default); false when the caller shows the job. */
  showJob?: boolean;
  /** False when the change has no undo. */
  undo?: boolean;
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
const NARROWED_NOTICE = 'Check what your choice will do.';

/** Whether a picked value is no longer what was reviewed; refused targets are not compared. */
function outdated(reviewed: Plan, next: Plan, picks: PlanPick[]): boolean {
  return picks.some(({ target, fields }) => {
    const id = encodeTarget(target);
    const now = next.items.find((i) => encodeTarget(i.target) === id);
    const then = reviewed.items.find((i) => encodeTarget(i.target) === id);
    return (
      !!now &&
      fields.some(
        (f) =>
          JSON.stringify(now.before[f]) !== JSON.stringify(then?.before[f]),
      )
    );
  });
}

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
    let notice = request.notice;
    let retried = false;
    for (;;) {
      const answer = await this.confirm(request.title, plan, notice);
      if (answer === false) return null;
      if (answer !== true) {
        const next = await firstValueFrom(plan.narrow!(answer));
        if (outdated(plan, next, answer)) {
          plan = await request.preview();
          notice = STALE_NOTICE;
          continue;
        }
        plan = next;
        if (next.refusals.length > 0 || next.items.some((i) => i.relocation)) {
          notice = NARROWED_NOTICE;
          continue;
        }
      }
      try {
        const result = await request.apply(plan.token);
        this.report(request, result, offerUndo);
        return result;
      } catch (error) {
        if (retried || !hasProblemType(error, '/problems/plan-stale')) {
          throw error;
        }
        retried = true;
        plan = await request.preview();
        notice = STALE_NOTICE;
      }
    }
  }

  private report(
    { title, showJob = true, undo = true }: DryRunRequest,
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
        action:
          adapter && undo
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
  ): Promise<boolean | PlanPick[]> {
    const ref = this.modals.open<
      DryRunDialog,
      DryRunDialogData,
      boolean | PlanPick[]
    >(DryRunDialog, { size: 'dialog', data: { title, plan, notice } });
    return (await firstValueFrom(ref.closed, { defaultValue: false })) ?? false;
  }
}
