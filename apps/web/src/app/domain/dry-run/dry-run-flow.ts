import { inject, Injectable } from '@angular/core';
import { hasProblemType } from '@rn-forge/ng/core';
import { RnfModals } from '@rn-forge/ng-tailwind';
import { firstValueFrom } from 'rxjs';
import { JobRef, Plan } from '../media/media';
import { DryRunDialog, DryRunDialogData } from './dry-run-dialog';

/** What an apply returns: an audit batch, or a job that will produce one. */
export type ApplyResult = { batchId: string } | JobRef;

export interface DryRunRequest {
  title: string;
  preview: () => Promise<Plan>;
  apply: (token: string) => Promise<ApplyResult>;
}

const STALE_NOTICE =
  'The library changed since the preview. Review the new plan.';

/** Preview, confirm and apply one mutation (ADR-0009). */
@Injectable({ providedIn: 'root' })
export class DryRunFlow {
  private readonly modals = inject(RnfModals);

  /** Resolves with the apply's result, or null when cancelled or nothing changes. */
  async run(request: DryRunRequest): Promise<ApplyResult | null> {
    let plan = await request.preview();
    let notice: string | undefined;
    for (let retried = false; ; retried = true) {
      if (!(await this.confirm(request.title, plan, notice))) return null;
      try {
        return await request.apply(plan.token);
      } catch (error) {
        if (retried || !hasProblemType(error, '/problems/plan-stale')) {
          throw error;
        }
        plan = await request.preview();
        notice = STALE_NOTICE;
      }
    }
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
