import { computed, inject, Injectable, Signal } from '@angular/core';
import { RnfTriStateInitial } from '@rn-forge/ng-tailwind';
import { firstValueFrom } from 'rxjs';
import {
  bulkEditCreate,
  CommonTagOut,
  commonTagsCreate,
  JobSubmitted,
  PlanOut,
} from '../../api/client';
import { LiveState } from '../../core/live/live-state';
import { mediaCapabilities } from '../media/capabilities';
import { TrackFields } from '../media/fields';
import {
  ApplyResult,
  Capability,
  FieldDescriptor,
  MediaTarget,
  Plan,
  TagValue,
} from '../media/media';
import { toPlan } from '../media/plan';
import { BulkAdapter, BulkCommon, BulkOperation } from './bulk';

function trackIds(targets: readonly MediaTarget[]): number[] {
  return targets.map((target) => {
    if (target.kind !== 'track') throw new Error('Bulk edit takes tracks only');
    return target.id;
  });
}

/** The API reports counts, not the distinct values, so a mixed text stands for them. */
function initialValue(
  field: FieldDescriptor,
  common: CommonTagOut | undefined,
  scopeCount: number,
): RnfTriStateInitial<TagValue> {
  const list = field.kind === 'list';
  if (common?.uniform) return { value: common.value };
  const present = common?.presentCount ?? 0;
  if (!common || present === 0) return { value: list ? [] : null };
  const text =
    present < scopeCount
      ? `Set on ${present} of ${scopeCount} tracks`
      : `${common.distinctCount} different values`;
  return { mixed: [list ? [text] : text] };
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
    const { fields: found, scopeCount } = res.data;
    return {
      fields,
      values: Object.fromEntries(
        fields.map((f) => [f.key, initialValue(f, found[f.key], scopeCount)]),
      ),
    };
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
