import { RnfTriStateInitial } from '@rn-forge/ng-tailwind';
import { BulkAdapter, BulkCommon, BulkOperation } from '../bulk-edit/bulk';
import {
  FieldDescriptor,
  MediaTarget,
  TagValue,
  TagValues,
} from '../media/media';

/** What the fake bulk adapter is built from. */
export interface FakeBulkOptions {
  items: { target: MediaTarget; tags: TagValues }[];
  fields?: FieldDescriptor[];
}

/** A `BulkAdapter` over in-memory items that records its calls. */
export interface FakeBulkAdapter extends BulkAdapter {
  readonly calls: { op: 'common' | 'apply'; args: unknown[] }[];
}

const DEFAULT_FIELDS: FieldDescriptor[] = [
  { key: 'title', label: 'Title', kind: 'text' },
  { key: 'year', label: 'Year', kind: 'number' },
  { key: 'genres', label: 'Genres', kind: 'list' },
  { key: 'comments', label: 'Comments', kind: 'text' },
];

/** Creates a fake bulk adapter over `options.items`. */
export function createFakeBulkAdapter(
  options: FakeBulkOptions,
): FakeBulkAdapter {
  const fields = options.fields ?? DEFAULT_FIELDS;
  const calls: FakeBulkAdapter['calls'] = [];

  const common = (targets: readonly MediaTarget[]): Promise<BulkCommon> => {
    calls.push({ op: 'common', args: [targets] });
    const values: Record<string, RnfTriStateInitial<TagValue>> = {};
    for (const field of fields) {
      const distinct = new Map<string, TagValue>();
      for (const item of options.items) {
        const value = item.tags[field.key] ?? null;
        distinct.set(JSON.stringify(value), value);
      }
      const all = Array.from(distinct.values());
      values[field.key] =
        all.length <= 1 ? { value: all[0] ?? null } : { mixed: all };
    }
    return Promise.resolve({ fields, values, missing: [] });
  };

  const after = (before: TagValues, operations: readonly BulkOperation[]) => {
    const tags = { ...before };
    for (const op of operations) {
      tags[op.field] = op.op === 'set' ? op.value : null;
    }
    return tags;
  };

  function apply(
    targets: readonly MediaTarget[],
    operations: readonly BulkOperation[],
    dryRun: true,
  ): Promise<import('../media/media').Plan>;
  function apply(
    targets: readonly MediaTarget[],
    operations: readonly BulkOperation[],
    dryRun: false,
    token: string,
  ): Promise<{ batchId: string }>;
  function apply(
    targets: readonly MediaTarget[],
    operations: readonly BulkOperation[],
    dryRun: boolean,
    token?: string,
  ): Promise<unknown> {
    calls.push({
      op: 'apply',
      args:
        token === undefined
          ? [targets, operations, dryRun]
          : [targets, operations, dryRun, token],
    });
    if (!dryRun) return Promise.resolve({ batchId: 'bulk-batch-1' });
    return Promise.resolve({
      token: 'bulk-1',
      refusals: [],
      items: targets.map((target) => {
        const found = options.items.find(
          (i) => JSON.stringify(i.target) === JSON.stringify(target),
        );
        const before = found?.tags ?? {};
        return { target, before, after: after(before, operations) };
      }),
    });
  }

  return { calls, common, apply };
}
