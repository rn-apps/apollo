import { inject, Injectable, signal, Signal } from '@angular/core';
import { forkJoin, from, map, Observable, throwError } from 'rxjs';
import { tracksGet } from '../../api/client';
import { TrackFields } from './fields';
import {
  ApplyResult,
  Capabilities,
  MediaAdapter,
  MediaItem,
  MediaOp,
  MediaTarget,
  Plan,
  ReplaceSource,
  TagValue,
  TagValues,
  TrimRange,
} from './media';

export const EDITING_UNAVAILABLE = 'Editing arrives with tag editing';

const OPS: MediaOp[] = ['tags', 'clean', 'artwork', 'trim', 'replace', 'check'];

const camel = (name: string): string =>
  name.replace(/_([a-z])/g, (_, c: string) => c.toUpperCase());

function toTagValue(v: unknown): TagValue {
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

const unavailable = <T>(): Observable<T> =>
  throwError(() => new Error(EDITING_UNAVAILABLE));

/** Loads library tracks into the media editor; editing arrives with E6. */
@Injectable()
export class TrackMediaAdapter implements MediaAdapter {
  private readonly fields = inject(TrackFields);
  private readonly caps = signal<Capabilities>(
    Object.fromEntries(
      OPS.map((op) => [op, { available: false, reason: EDITING_UNAVAILABLE }]),
    ) as Capabilities,
  ).asReadonly();

  load(target: MediaTarget): Observable<MediaItem> {
    if (target.kind !== 'track') {
      return throwError(() => new Error('Songs opens library tracks only'));
    }
    const id = target.id;
    return forkJoin([
      from(tracksGet({ path: { track_id: id }, throwOnError: true })),
      this.fields.descriptors(),
    ]).pipe(
      map(([res, fields]): MediaItem => {
        const track = res.data;
        const record = track as Record<string, unknown>;
        return {
          target,
          title: track.title ?? '',
          artist: track.artist ?? '',
          fields,
          tags: Object.fromEntries(
            fields.map((d) => [d.key, toTagValue(record[camel(d.key)])]),
          ),
          check: { status: 'unchecked', issues: [] },
          artworkUrl: null,
          audioUrl: `/v1/tracks/${id}/audio`,
          quality: {
            format: track.format ?? '',
            bitrateKbps:
              track.bitrate == null ? null : Math.round(track.bitrate / 1000),
            sampleRateHz: track.samplerate ?? null,
          },
        };
      }),
    );
  }

  capabilities(target: MediaTarget): Signal<Capabilities> {
    void target;
    return this.caps;
  }

  saveTags(t: MediaTarget, c: TagValues, dryRun: true): Observable<Plan>;
  saveTags(
    t: MediaTarget,
    c: TagValues,
    dryRun: false,
    token: string,
  ): Observable<ApplyResult>;
  saveTags(): Observable<Plan | ApplyResult> {
    return unavailable();
  }

  cleanTags(t: MediaTarget, dryRun: true): Observable<Plan>;
  cleanTags(
    t: MediaTarget,
    dryRun: false,
    token: string,
  ): Observable<ApplyResult>;
  cleanTags(): Observable<Plan | ApplyResult> {
    return unavailable();
  }

  tagsFromPath(t: MediaTarget, dryRun: true): Observable<Plan>;
  tagsFromPath(
    t: MediaTarget,
    dryRun: false,
    token: string,
  ): Observable<ApplyResult>;
  tagsFromPath(): Observable<Plan | ApplyResult> {
    return unavailable();
  }

  trim(t: MediaTarget, r: TrimRange, dryRun: true): Observable<Plan>;
  trim(
    t: MediaTarget,
    r: TrimRange,
    dryRun: false,
    token: string,
  ): Observable<ApplyResult>;
  trim(): Observable<Plan | ApplyResult> {
    return unavailable();
  }

  replace(t: MediaTarget, s: ReplaceSource, dryRun: true): Observable<Plan>;
  replace(
    t: MediaTarget,
    s: ReplaceSource,
    dryRun: false,
    token: string,
  ): Observable<ApplyResult>;
  replace(): Observable<Plan | ApplyResult> {
    return unavailable();
  }
}
