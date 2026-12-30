import { effect, inject, Injectable, Injector } from '@angular/core';
import { problemMessage } from '@rn-forge/ng/core';
import { RnfToasts } from '@rn-forge/ng-tailwind';
import { firstValueFrom, from, map } from 'rxjs';
import { jobsGet, relocateApply, relocatePlan } from '../../api/client';
import { TERMINAL_STATES } from '../../core/live/frames';
import { LiveState } from '../../core/live/live-state';
import { DryRunFlow } from '../dry-run/dry-run-flow';
import { ApplyResult } from '../media/media';
import { toPlan } from '../media/plan';

/** What a `relocate` job leaves in its `result`. */
interface RelocateResult {
  batchId?: string;
  changed: number;
  failed: unknown[];
  musicFailed: number;
}

/** Moves tracks to where their tags put them, through the dry-run flow. */
@Injectable({ providedIn: 'root' })
export class Relocate {
  private readonly flow = inject(DryRunFlow);
  private readonly toasts = inject(RnfToasts);
  private readonly injector = inject(Injector);

  /** As `DryRunFlow.run`; once the job ends, a toast reports it and offers Undo. */
  async run(ids: number[]): Promise<ApplyResult | null> {
    const result = await this.flow.run({
      title: 'Relocate files',
      preview: () =>
        firstValueFrom(
          from(relocatePlan({ body: { ids }, throwOnError: true })).pipe(
            map(({ data }) => ({
              ...toPlan(data),
              affected: data.affected,
              truncated: data.truncated,
            })),
          ),
        ),
      apply: async (planToken) => {
        const { data } = await relocateApply({
          body: { ids, planToken },
          throwOnError: true,
        });
        return { jobId: data.jobId };
      },
    });
    if (result && 'jobId' in result) this.watch(result.jobId);
    return result;
  }

  private watch(jobId: string): void {
    // Looked up here: injecting it up front would open the event stream early.
    const live = this.injector.get(LiveState);
    const watcher = effect(
      () => {
        const state = live.lastFrames().get(jobId)?.state;
        if (!state || !TERMINAL_STATES.has(state)) return;
        watcher.destroy();
        void this.report(jobId).catch((error: unknown) => this.fail(error));
      },
      { injector: this.injector },
    );
  }

  private async report(jobId: string): Promise<void> {
    const { data } = await jobsGet({
      path: { job_id: jobId },
      throwOnError: true,
    });
    const result = data.result as RelocateResult | null;
    const batchId = result?.batchId;
    if (!result || !batchId) return;
    const { changed, failed, musicFailed } = result;
    this.toasts.show({
      message: [
        `Moved ${changed} file${changed === 1 ? '' : 's'}`,
        ...(failed.length ? [`${failed.length} failed`] : []),
        ...(musicFailed ? [`Music.app not updated for ${musicFailed}`] : []),
      ].join(' · '),
      tone: 'success',
      action: {
        label: 'Undo',
        run: () =>
          void this.flow
            .undo(batchId)
            .catch((error: unknown) => this.fail(error)),
      },
    });
  }

  private fail(error: unknown): void {
    this.toasts.show({ message: problemMessage(error), tone: 'danger' });
  }
}
