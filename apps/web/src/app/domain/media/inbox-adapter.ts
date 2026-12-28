import { inject, Injectable, Signal, signal } from '@angular/core';
import { forkJoin, from, map, Observable } from 'rxjs';
import { InboxDetailOut, inboxProbe } from '../../api/client';
import {
  camel,
  NOT_AVAILABLE_YET,
  toTagValue,
  unavailable,
} from './adapter-common';
import { inboxArtworkUrl } from './artwork';
import { TrackFields } from './fields';
import {
  ApplyResult,
  Capabilities,
  FieldDescriptor,
  MediaAdapter,
  MediaItem,
  MediaOp,
  MediaQuality,
  MediaTarget,
  MISSING_TAG,
  Plan,
  ReplaceSource,
  TagValues,
  TrimRange,
} from './media';

const OPERATIONS: MediaOp[] = [
  'tags',
  'clean',
  'artwork',
  'trim',
  'replace',
  'check',
];

const CAPABILITIES = Object.fromEntries(
  OPERATIONS.map((op) => [
    op,
    {
      available: false,
      reason:
        op === 'replace'
          ? 'Replace works on library tracks only'
          : NOT_AVAILABLE_YET,
    },
  ]),
) as Capabilities;

/** A staged file's audio URL. */
export function inboxAudioUrl(path: string): string {
  return `/v1/inbox/audio?path=${encodeURIComponent(path)}`;
}

function toCheck(
  file: InboxDetailOut,
  fields: readonly FieldDescriptor[],
): MediaItem['check'] {
  if (file.check.state === 'unreadable') {
    return {
      status: 'error',
      issues: [{ code: 'unreadable', message: file.error ?? 'Unreadable' }],
    };
  }
  return {
    status: file.check.state === 'ready' ? 'ok' : 'warning',
    issues: file.check.missing.map((key) => ({
      code: MISSING_TAG,
      field: key,
      message: `${fields.find((f) => f.key === key)?.label ?? key} is missing`,
    })),
  };
}

/** Loads staged inbox files into the media editor; nothing can be changed yet. */
@Injectable()
export class InboxMediaAdapter implements MediaAdapter {
  private readonly fields = inject(TrackFields);
  private readonly caps = signal(CAPABILITIES).asReadonly();

  load(target: MediaTarget): Observable<MediaItem> {
    const { path } = target as Extract<MediaTarget, { kind: 'inbox' }>;
    return forkJoin([
      from(inboxProbe({ query: { path }, throwOnError: true })),
      this.fields.descriptors(),
    ]).pipe(
      map(([res, all]): MediaItem => {
        const file = res.data;
        const record = file as Record<string, unknown>;
        // The API cannot stage a mood.
        const fields = all.filter((d) => d.key !== 'mood');
        return {
          target,
          path: file.path,
          title: file.title ?? '',
          artist: file.artist ?? '',
          fields,
          tags: Object.fromEntries(
            fields.map((d) => [d.key, toTagValue(record[camel(d.key)])]),
          ),
          check: toCheck(file, fields),
          artworkUrl: inboxArtworkUrl(path, file.hasArtwork),
          audioUrl: inboxAudioUrl(path),
          duration: file.length ?? null,
          quality: {
            format: file.format ?? '',
            bitrateKbps:
              file.bitrate == null ? null : Math.round(file.bitrate / 1000),
            sampleRateHz: null,
          },
        };
      }),
    );
  }

  capabilities(target: MediaTarget): Signal<Capabilities> {
    void target;
    return this.caps;
  }

  probe(t: MediaTarget, s: ReplaceSource): Observable<MediaQuality>;
  probe(): Observable<MediaQuality> {
    return unavailable();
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
