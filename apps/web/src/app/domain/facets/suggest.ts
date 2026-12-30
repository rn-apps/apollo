import { RnfSuggestion } from '@rn-forge/ng-tailwind';
import { catchError, from, map, Observable, of, switchMap, timer } from 'rxjs';
import { facetsGet } from '../../api/client';

const DEBOUNCE_MS = 200;
const LIMIT = 10;

/**
 * A library facet's values for typed text, after a wait that `switchMap` in the
 * caller turns into a debounce. A null field or a failure suggests nothing.
 */
export function suggestions(
  field: string | null,
  prefix: string,
): Observable<RnfSuggestion[]> {
  const none: RnfSuggestion[] = [];
  if (prefix === '' || field === null) return of(none);
  return timer(DEBOUNCE_MS).pipe(
    switchMap(() =>
      from(
        facetsGet({
          path: { field },
          query: { prefix, limit: LIMIT },
          throwOnError: true,
        }),
      ),
    ),
    map(({ data }) => data.values.map(({ value }) => ({ value }))),
    catchError(() => of(none)),
  );
}
