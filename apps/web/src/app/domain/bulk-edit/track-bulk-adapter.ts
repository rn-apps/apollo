import { computed, inject, Injectable, Signal } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import {
  bulkEditCreate,
  commonTagsCreate,
  JobSubmitted,
  PlanOut,
} from '../../api/client';
import { LiveState } from '../../core/live/live-state';
import { mediaCapabilities } from '../media/capabilities';
import { TrackFields } from '../media/fields';
import { ApplyResult, Capability, MediaTarget, Plan } from '../media/media';
import { toPlan } from '../media/plan';
import { BulkAdapter, BulkCommon, BulkOperation, toBulkCommon } from './bulk';

function trackIds(targets: readonly MediaTarget[]): number[] {
  return targets.map((target) => {
    if (target.kind !== 'track') throw new Error('Bulk edit takes tracks only');
    return target.id;
  });
}

/** Edits many library tracks' tags through the bulk-edit route. */
@Injectable()
export class TrackBulkAdapter implements BulkAdapter {
  private readonly fields = inject(TrackFields);
  private readonly live = inject(LiveState);
  readonly capability: Signal<Capability> = computed(
    () => mediaCapabilities(this.live.status()).tags,
  );

  async common(targets: readonly MediaTarget[]): Promise<BulkCommon> {
    const ids = trackIds(targets);
    const [res, fields] = await Promise.all([
      commonTagsCreate({ body: { ids }, throwOnError: true }),
      firstValueFrom(this.fields.descriptors()),
    ]);
    return toBulkCommon(fields, res.data, 'tracks');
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
      ids: trackIds(targets),
      operations: [...operations],
      dryRun,
    };
    const res = await bulkEditCreate({
      body: dryRun ? body : { ...body, planToken: token },
      throwOnError: true,
    });
    if (!dryRun) return { jobId: (res.data as JobSubmitted).jobId };
    const out = res.data as PlanOut;
    return {
      ...toPlan(out),
      affected: out.affected,
      truncated: out.truncated,
    };
  }
}
