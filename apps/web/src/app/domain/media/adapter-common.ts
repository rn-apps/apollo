import { Observable, throwError } from 'rxjs';
import { TagValue } from './media';

export const NOT_AVAILABLE_YET = 'Not available yet';

/** A field's key as the API's wire names spell it. */
export const camel = (name: string): string =>
  name.replace(/_([a-z])/g, (_, c: string) => c.toUpperCase());

export function toTagValue(v: unknown): TagValue {
  if (
    typeof v === 'string' ||
    typeof v === 'number' ||
    typeof v === 'boolean'
  ) {
    return v;
  }
  if (Array.isArray(v) && v.every((e) => typeof e === 'string')) {
    return v as string[];
  }
  return null;
}

/** The failure of an operation that has no route yet. */
export const unavailable = <T>(): Observable<T> =>
  throwError(() => new Error(NOT_AVAILABLE_YET));
