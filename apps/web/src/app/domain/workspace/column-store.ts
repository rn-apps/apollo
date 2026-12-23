import { LocalStorageService } from '@rn-forge/ng/core';
import { GridColumnState, reconcileColumns } from '@rn-forge/ng/data';
import { ColumnSetName, defaultColumnState } from './columns';

const keyOf = (set: ColumnSetName) => `columns.${set}`;

const isState = (value: unknown): value is GridColumnState[] | null =>
  value === null ||
  (Array.isArray(value) &&
    value.every(
      (item) =>
        typeof item?.id === 'string' &&
        typeof item?.visible === 'boolean' &&
        typeof item?.width === 'string',
    ));

/** The column state of `set`: what was saved, reconciled with the catalogue; the defaults when nothing usable was saved. */
export function loadColumns(
  storage: LocalStorageService,
  set: ColumnSetName,
): GridColumnState[] {
  const { value } = storage.tryGetJSON<GridColumnState[] | null>(keyOf(set), {
    validate: isState,
    fallback: null,
  });
  return reconcileColumns(value, defaultColumnState(set));
}

/** Remembers `state` as the column state of `set`. */
export function saveColumns(
  storage: LocalStorageService,
  set: ColumnSetName,
  state: readonly GridColumnState[],
): void {
  storage.trySetJSON(keyOf(set), state);
}
