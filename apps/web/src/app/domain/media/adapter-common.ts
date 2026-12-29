import { Observable, throwError } from 'rxjs';
import type { JobSubmitted, PlanOut, ReplacePlanOut } from '../../api/client';
import {
  ApplyResult,
  MediaQuality,
  Plan,
  ReplaceSource,
  TagValue,
} from './media';
import { toPlan } from './plan';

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

/** A replace route's request body, but for the inbox path. */
export const replaceBody = (
  source: ReplaceSource,
  dryRun: boolean,
  token?: string,
) => ({
  ...('path' in source
    ? { sourcePath: source.path }
    : { sourceUrl: source.url }),
  force: source.force ?? false,
  dryRun,
  ...(token && { planToken: token }),
});

/** A replace route's answer: the plan on a dry run, else the job. */
export const toReplaceOutcome = (
  data: unknown,
  dryRun: boolean,
): Plan | ApplyResult =>
  dryRun ? toPlan(data as PlanOut) : { jobId: (data as JobSubmitted).jobId };

/** The candidate's quality; the server has none for a URL until it downloads. */
export const candidateQuality = ({
  candidate,
}: ReplacePlanOut): MediaQuality =>
  candidate
    ? {
        format: candidate.format,
        bitrateKbps: Math.round(candidate.bitrate / 1000),
        sampleRateHz: candidate.samplerate,
      }
    : { format: '', bitrateKbps: null, sampleRateHz: null };
