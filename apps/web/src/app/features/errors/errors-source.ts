import { ErrorOut, errorsList, Rule } from '../../api/client';
import { MediaListSource } from '../../domain/workspace/media-list';
import { toRow } from '../../domain/workspace/track-row';

/** The rules a track can break, in the API's order, with their filter labels. */
export const RULES: readonly { key: Rule; label: string }[] = [
  { key: 'missing-tags', label: 'Missing tags' },
  { key: 'path-mismatch', label: 'Path mismatch' },
  { key: 'unreadable', label: 'Unreadable' },
  { key: 'file-missing', label: 'File missing' },
  { key: 'audio', label: 'Audio' },
];

/** The rule, if the API knows it. */
export const knownRule = (value: string | null | undefined) =>
  RULES.find((rule) => rule.key === value)?.key ?? null;

/** What is wrong with a track, in words. */
function findings({ check, rules }: ErrorOut): string[] {
  const words: Record<Rule, () => string> = {
    'file-missing': () => 'File missing',
    'missing-tags': () => `Missing ${check.missing.join(', ')}`,
    'path-mismatch': () =>
      `Path mismatch ${Object.keys(check.inconsistent).join(', ')}`,
    unreadable: () => 'Tags unreadable',
    audio: () => check.error ?? 'Audio cannot be decoded',
  };
  return rules.map((rule) => words[rule]());
}

/** The failing tracks, from `GET /v1/errors`, as workspace rows. */
export function createErrorsSource(): MediaListSource {
  return {
    kind: 'track',
    fetch: (pageToken, pageSize, query, sort, exact) =>
      errorsList({
        query: {
          pageToken,
          pageSize,
          q: query,
          sort: sort || null,
          rule: knownRule(exact?.['rule']),
        },
        throwOnError: true,
      }).then(({ data }) => ({
        ...data,
        items: data.items.map((item) => ({
          ...toRow(item.track),
          findings: findings(item),
        })),
      })),
  };
}
