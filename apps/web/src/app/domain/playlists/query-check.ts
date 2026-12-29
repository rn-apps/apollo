import { problemMessage } from '@rn-forge/ng/core';
import { tracksList } from '../../api/client';
import { grouped } from '../../core/format';

export const NEEDS_QUERY = 'A smart playlist requires a query.';

/** What checking a smart playlist's query said. */
export interface QueryCheck {
  query: string;
  valid: boolean;
  message: string;
}

/** Runs a query against the library for its match count or its problem. */
export async function checkQuery(query: string): Promise<QueryCheck> {
  if (query === '') return { query, valid: false, message: NEEDS_QUERY };
  try {
    const { data } = await tracksList({
      query: { q: query, pageSize: 1 },
      throwOnError: true,
    });
    const count = grouped(data.totalSize ?? 0);
    return { query, valid: true, message: `Valid query · ${count} matches` };
  } catch (error) {
    return { query, valid: false, message: problemMessage(error) };
  }
}
