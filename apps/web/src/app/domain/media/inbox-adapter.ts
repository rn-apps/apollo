import { inject, Injectable, Signal, signal } from '@angular/core';
import { defer, forkJoin, from, map, Observable } from 'rxjs';
import {
  inboxArtworkDelete,
  inboxArtworkPut,
  inboxCleanTags,
  InboxDetailOut,
  inboxEdit,
  InboxPlanOut,
  inboxProbe,
} from '../../api/client';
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
  ArtworkSource,
  Capabilities,
  Capability,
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
import { toInboxPlan } from './plan';

/** The operations with no inbox route. */
const PENDING: MediaOp[] = ['trim', 'replace', 'check'];

// The tag and artwork routes need no server capability.
const CAPABILITIES: Capabilities = {
  ...(Object.fromEntries(
    PENDING.map((op) => [
      op,
      {
        available: false,
        reason:
          op === 'replace'
            ? 'Replace works on library tracks only'
            : NOT_AVAILABLE_YET,
      },
    ]),
  ) as Capabilities),
  tags: { available: true },
  clean: { available: true },
  artwork: { available: true },
};

/** A mutation route's answer: the plan on a dry run, else the batch. */
const toOutcome = (data: unknown, dryRun: boolean): Plan | ApplyResult =>
  dryRun
    ? toInboxPlan(data as InboxPlanOut)
    : { batchId: (data as { batchId: string }).batchId };

const pathOf = (target: MediaTarget): string =>
  (target as Extract<MediaTarget, { kind: 'inbox' }>).path;

/** A staged file's audio URL. */
export function inboxAudioUrl(path: string): string {
  return `/v1/inbox/audio?path=${encodeURIComponent(path)}`;
}

/** The fields a staged file has: the API cannot stage a mood, and saving moves no file. */
export const stagedFields = (
  fields: readonly FieldDescriptor[],
): FieldDescriptor[] =>
  fields
    .filter((d) => d.key !== 'mood')
    .map((d) => ({ ...d, affectsPath: false }));

function toCheck(
  file: InboxDetailOut,
  fields: readonly FieldDescriptor[],
): MediaItem['check'] {
  if (file.check.state === 'unreadable') {
    return {
      status: 'error',
      state: 'unreadable',
      issues: [{ code: 'unreadable', message: file.error ?? 'Unreadable' }],
    };
  }
  return {
    status: file.check.state === 'ready' ? 'ok' : 'warning',
    state: file.check.state,
    issues: file.check.missing.map((key) => {
      const label = fields.find((f) => f.key === key)?.label ?? key;
      return {
        code: MISSING_TAG,
        field: key,
        label,
        message: `${label} is missing`,
      };
    }),
  };
}

/** Loads staged inbox files into the media editor and saves or cleans their tags. */
@Injectable()
export class InboxMediaAdapter implements MediaAdapter {
  private readonly fields = inject(TrackFields);
  private readonly caps = signal(CAPABILITIES).asReadonly();

  readonly artworkFromUrl = signal<Capability>({
    available: true,
  }).asReadonly();

  setArtwork(t: MediaTarget, s: ArtworkSource, dryRun: true): Observable<Plan>;
  setArtwork(
    t: MediaTarget,
    s: ArtworkSource,
    dryRun: false,
    token: string,
  ): Observable<ApplyResult>;
  setArtwork(
    target: MediaTarget,
    source: ArtworkSource,
    dryRun: boolean,
    token?: string,
  ): Observable<Plan | ApplyResult> {
    const path = pathOf(target);
    return defer(() =>
      from(
        source === null
          ? inboxArtworkDelete({
              query: dryRun
                ? { path, dryRun }
                : { path, dryRun, planToken: token },
              throwOnError: true,
            })
          : inboxArtworkPut({
              query: { path },
              body: dryRun
                ? { ...source, dryRun }
                : { ...source, dryRun, planToken: token },
              throwOnError: true,
            }),
      ).pipe(map((res) => toOutcome(res.data, dryRun))),
    );
  }

  load(target: MediaTarget): Observable<MediaItem> {
    const path = pathOf(target);
    return forkJoin([
      from(inboxProbe({ query: { path }, throwOnError: true })),
      this.fields.descriptors(),
    ]).pipe(
      map(([res, all]): MediaItem => {
        const file = res.data;
        const record = file as Record<string, unknown>;
        const fields = stagedFields(all);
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
          origin: {
            source: file.source ?? null,
            jobId: file.jobId ?? null,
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
  saveTags(
    target: MediaTarget,
    changes: TagValues,
    dryRun: boolean,
    token?: string,
  ): Observable<Plan | ApplyResult> {
    const path = pathOf(target);
    return defer(() =>
      from(
        inboxEdit({
          body: dryRun
            ? { path, changes, dryRun }
            : { path, changes, dryRun, planToken: token },
          throwOnError: true,
        }),
      ).pipe(map((res) => toOutcome(res.data, dryRun))),
    );
  }

  cleanTags(t: MediaTarget, dryRun: true): Observable<Plan>;
  cleanTags(
    t: MediaTarget,
    dryRun: false,
    token: string,
  ): Observable<ApplyResult>;
  cleanTags(
    target: MediaTarget,
    dryRun: boolean,
    token?: string,
  ): Observable<Plan | ApplyResult> {
    const path = pathOf(target);
    return defer(() =>
      from(
        inboxCleanTags({
          body: dryRun ? { path, dryRun } : { path, dryRun, planToken: token },
          throwOnError: true,
        }),
      ).pipe(map((res) => toOutcome(res.data, dryRun))),
    );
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
