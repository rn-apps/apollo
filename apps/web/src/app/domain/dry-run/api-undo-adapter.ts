import { Injectable } from '@angular/core';
import { JobSubmitted, PlanOut, undoCreate } from '../../api/client';
import { ApplyResult, Plan } from '../media/media';
import { toPlan } from '../media/plan';
import type { UndoAdapter } from './dry-run-flow';

/** Undoes one audit batch through the API; the apply queues an `undo` job. */
@Injectable()
export class ApiUndoAdapter implements UndoAdapter {
  /** The batch each previewed token reverses. */
  private readonly batches = new Map<string, string>();

  async preview(batchId: string): Promise<Plan> {
    const res = await undoCreate({
      path: { batch_id: batchId },
      body: { dryRun: true },
      throwOnError: true,
    });
    const plan = toPlan(res.data as PlanOut);
    this.batches.set(plan.token, batchId);
    return plan;
  }

  async apply(token: string): Promise<ApplyResult> {
    const batchId = this.batches.get(token);
    if (batchId === undefined) throw new Error('Preview the undo first');
    const res = await undoCreate({
      path: { batch_id: batchId },
      body: { dryRun: false, planToken: token },
      throwOnError: true,
    });
    return { jobId: (res.data as JobSubmitted).jobId };
  }
}
