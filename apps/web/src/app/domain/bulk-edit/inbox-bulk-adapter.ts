import { inject, Injectable } from '@angular/core';
import { injectInvalidation } from '@rn-forge/ng/core';
import { RnfToasts } from '@rn-forge/ng-tailwind';
import { firstValueFrom } from 'rxjs';
import {
  InboxBulkApplyOut,
  inboxBulkEdit,
  inboxCommonTags,
  InboxPlanOut,
} from '../../api/client';
import type { ApolloKey } from '../../core/live/invalidation-keys';
import { TrackFields } from '../media/fields';
import { stagedFields } from '../media/inbox-adapter';
import { ApplyResult, MediaTarget, Plan } from '../media/media';
import { toInboxPlan } from '../media/plan';
import { BulkAdapter, BulkCommon, BulkOperation, toBulkCommon } from './bulk';

function inboxPaths(targets: readonly MediaTarget[]): string[] {
  return targets.map((target) => {
    if (target.kind !== 'inbox') {
      throw new Error('Inbox bulk edit takes staged files only');
    }
    return target.path;
  });
}

/** Edits many staged files' tags through the inbox bulk-edit route. */
@Injectable()
export class InboxBulkAdapter implements BulkAdapter {
  private readonly fields = inject(TrackFields);
  private readonly invalidation = injectInvalidation<ApolloKey>();
  private readonly toasts = inject(RnfToasts);

  async common(targets: readonly MediaTarget[]): Promise<BulkCommon> {
    const paths = inboxPaths(targets);
    const [res, fields] = await Promise.all([
      inboxCommonTags({ body: { paths }, throwOnError: true }),
      firstValueFrom(this.fields.descriptors()),
    ]);
    return toBulkCommon(stagedFields(fields), res.data, 'files');
  }

  apply(
    targets: readonly MediaTarget[],
    operations: readonly BulkOperation[],
    dryRun: true,
  ): Promise<Plan>;
  apply(
    targets: readonly MediaTarget[],
    operations: readonly BulkOperation[],
    dryRun: false,
    token: string,
  ): Promise<ApplyResult>;
  async apply(
    targets: readonly MediaTarget[],
    operations: readonly BulkOperation[],
    dryRun: boolean,
    token?: string,
  ): Promise<Plan | ApplyResult> {
    const body = {
      paths: inboxPaths(targets),
      operations: [...operations],
      dryRun,
    };
    const res = await inboxBulkEdit({
      body: dryRun ? body : { ...body, planToken: token },
      throwOnError: true,
    });
    if (dryRun) return toInboxPlan(res.data as InboxPlanOut);
    const { batchId, failed } = res.data as InboxBulkApplyOut;
    this.invalidation.invalidate('inbox', 'audit');
    if (failed.length > 0) {
      this.toasts.show({
        message: `${failed.length} could not be changed`,
        tone: 'danger',
      });
    }
    return { batchId };
  }
}
