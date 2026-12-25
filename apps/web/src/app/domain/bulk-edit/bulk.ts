import { InjectionToken, Signal } from '@angular/core';
import { RnfTriState, RnfTriStateInitial } from '@rn-forge/ng-tailwind';
import { ApplyResult } from '../dry-run/dry-run-flow';
import {
  Capability,
  FieldDescriptor,
  MediaTarget,
  Plan,
  TagValue,
} from '../media/media';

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
  /** Whether editing is possible now; absent means available. */
  capability?: Signal<Capability>;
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

/** A draft as the field's value; null when it is a number field's non-number. */
function toValue(field: FieldDescriptor, draft: FieldDraft): TagValue {
  if (field.kind === 'boolean') return draft === 'true';
  if (field.kind !== 'number') return draft;
  const n = Number(draft);
  return Number.isFinite(n) ? n : null;
}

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
      const value = toValue(field, state.value);
      if (value !== null) {
        operations.push({ op: 'set', field: field.key, value });
      }
    }
  }
  return operations;
}
