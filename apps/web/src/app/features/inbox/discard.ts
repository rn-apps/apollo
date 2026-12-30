import { inject, Injectable } from '@angular/core';
import { injectInvalidation, problemMessage } from '@rn-forge/ng/core';
import { RnfToasts } from '@rn-forge/ng-tailwind';
import {
  InboxBulkApplyOut,
  inboxDiscard,
  InboxPlanOut,
} from '../../api/client';
import type { ApolloKey } from '../../core/live/invalidation-keys';
import { DryRunFlow } from '../../domain/dry-run/dry-run-flow';
import { MediaTarget, Plan } from '../../domain/media/media';
import { toInboxPlan } from '../../domain/media/plan';

/** Moves staged files to trash through the dry-run flow. */
@Injectable({ providedIn: 'root' })
export class InboxDiscard {
  private readonly flow = inject(DryRunFlow);
  private readonly invalidation = injectInvalidation<ApolloKey>();
  private readonly toasts = inject(RnfToasts);

  async run(targets: readonly MediaTarget[]): Promise<void> {
    const paths = targets.flatMap((t) => (t.kind === 'inbox' ? [t.path] : []));
    const count = paths.length;
    try {
      await this.flow.run({
        title: `Discard ${count} ${count === 1 ? 'file' : 'files'}`,
        preview: () => this.preview(paths),
        apply: (token) => this.apply(paths, token),
      });
    } catch (error) {
      this.toasts.show({ message: problemMessage(error), tone: 'danger' });
    }
  }

  private async preview(paths: string[]): Promise<Plan> {
    const res = await inboxDiscard({
      body: { paths, dryRun: true },
      throwOnError: true,
    });
    const plan = toInboxPlan(res.data as InboxPlanOut);
    return {
      ...plan,
      items: plan.items.map((item) => ({
        ...item,
        relocation: {
          from: item.target.kind === 'inbox' ? item.target.path : '',
          to: 'Trash',
        },
      })),
    };
  }

  private async apply(
    paths: string[],
    token: string,
  ): Promise<{ batchId: string }> {
    const res = await inboxDiscard({
      body: { paths, dryRun: false, planToken: token },
      throwOnError: true,
    });
    const { batchId, failed } = res.data as InboxBulkApplyOut;
    this.invalidation.invalidate('inbox', 'audit');
    if (failed.length > 0) {
      this.toasts.show({
        message: `${failed.length} could not be discarded`,
        tone: 'danger',
      });
    }
    return { batchId };
  }
}
