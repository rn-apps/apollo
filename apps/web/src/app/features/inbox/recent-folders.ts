import { LocalStorageService } from '@rn-forge/ng/core';

const KEY = 'intake.recent';
const LIMIT = 5;

const isFolders = (value: unknown): value is string[] =>
  Array.isArray(value) && value.every((item) => typeof item === 'string');

/** The paths imported from, newest first; none when nothing usable was saved. */
export function loadRecentFolders(storage: LocalStorageService): string[] {
  const { value } = storage.tryGetJSON<string[]>(KEY, {
    validate: isFolders,
    fallback: [],
  });
  return (value ?? []).slice(0, LIMIT);
}

/** Puts `paths` first among the recent ones, without repeats. */
export function rememberFolders(
  storage: LocalStorageService,
  paths: readonly string[],
): void {
  const all = new Set([...paths, ...loadRecentFolders(storage)]);
  storage.trySetJSON(KEY, [...all].slice(0, LIMIT));
}
