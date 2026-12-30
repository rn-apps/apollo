import { LocalStorageService } from '@rn-forge/ng/core';
import { GridColumnState, reconcileColumns } from '@rn-forge/ng/data';
import { ColumnSetName } from './columns';

export type ColumnKey = ColumnSetName | 'jobs';

const keyOf = (key: ColumnKey) => `columns.${key}`;

const isState = (value: unknown): value is GridColumnState[] | null =>
  value === null ||
  (Array.isArray(value) &&
    value.every(
      (item) =>
        typeof item?.id === 'string' &&
        typeof item?.visible === 'boolean' &&
        typeof item?.width === 'string',
    ));

/** The column state of `key`: what was saved, reconciled with `defaults`; the defaults when nothing usable was saved. */
export function loadColumns(
  storage: LocalStorageService,
  key: ColumnKey,
  defaults: readonly GridColumnState[],
): GridColumnState[] {
  const { value } = storage.tryGetJSON<GridColumnState[] | null>(keyOf(key), {
    validate: isState,
    fallback: null,
  });
  return reconcileColumns(value, [...defaults]);
}

/** Remembers `state` as the column state of `key`. */
export function saveColumns(
  storage: LocalStorageService,
  key: ColumnKey,
  state: readonly GridColumnState[],
): void {
  storage.trySetJSON(keyOf(key), state);
}
