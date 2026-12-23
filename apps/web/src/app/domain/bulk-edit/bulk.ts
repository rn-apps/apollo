import { InjectionToken } from '@angular/core';
import { RnfTriState, RnfTriStateInitial } from '@rn-forge/ng-tailwind';
import { ApplyResult } from '../dry-run/dry-run-flow';
import { FieldDescriptor, MediaTarget, Plan, TagValue } from '../media/media';

/** One edit to apply to every target (ADR-0012); there is no "clear on blank". */
export type BulkOperation =
  | { op: 'set'; field: string; value: TagValue }
  | { op: 'delete'; field: string };

/** The targets' fields and their shared value, or the values they differ in. */
export interface BulkCommon {
  fields: FieldDescriptor[];
  values: Record<string, RnfTriStateInitial<TagValue>>;
}

/** Everything the bulk edit panel does goes through its adapter. */
export interface BulkAdapter {
  common(targets: readonly MediaTarget[]): Promise<BulkCommon>;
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
}

/** One bulk adapter per target kind, as `MEDIA_ADAPTERS` is for the editor. */
export const BULK_ADAPTERS = new InjectionToken<
  Record<MediaTarget['kind'], BulkAdapter>
>('BULK_ADAPTERS');

/** What a bulk edit control holds while editing: text for text and number fields, chips for lists. */
export type FieldDraft = string | string[];

/** Turns the touched fields' tri-states into operations, in field order. */
export function compileOperations(
  fields: readonly FieldDescriptor[],
  states: Readonly<Record<string, RnfTriState<FieldDraft>>>,
): BulkOperation[] {
  const operations: BulkOperation[] = [];
  for (const field of fields) {
    const state = states[field.key];
    if (!state || state.state === 'untouched') continue;
    if (state.state === 'delete') {
      operations.push({ op: 'delete', field: field.key });
    } else {
      const value = field.kind === 'number' ? Number(state.value) : state.value;
      operations.push({ op: 'set', field: field.key, value });
    }
  }
  return operations;
}
