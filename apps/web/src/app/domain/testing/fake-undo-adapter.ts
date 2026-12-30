import { ApplyResult, UndoAdapter } from '../dry-run/dry-run-flow';
import { Plan } from '../media/media';

/** An `UndoAdapter` that records its calls and resolves a fixed plan and result. */
export class FakeUndoAdapter implements UndoAdapter {
  /** Every call in order. */
  readonly calls: { op: 'preview' | 'apply'; arg: string }[] = [];

  constructor(
    private readonly plan: Plan,
    private readonly result: ApplyResult = { batchId: 'undo-1' },
  ) {}

  preview(batchId: string): Promise<Plan> {
    this.calls.push({ op: 'preview', arg: batchId });
    return Promise.resolve(this.plan);
  }

  apply(token: string): Promise<ApplyResult> {
    this.calls.push({ op: 'apply', arg: token });
    return Promise.resolve(this.result);
  }
}
