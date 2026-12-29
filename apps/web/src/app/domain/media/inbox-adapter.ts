import { computed, inject, Injectable, Signal, signal } from '@angular/core';
import { defer, forkJoin, from, map, Observable } from 'rxjs';
import {
  inboxArtworkDelete,
  inboxArtworkPut,
  inboxCleanTags,
  InboxDetailOut,
  inboxEdit,
  InboxPlanOut,
  inboxProbe,
  inboxReplace,
  inboxTrim,
  JobSubmitted,
  PlanOut,
  ReplacePlanOut,
} from '../../api/client';
import { LiveState } from '../../core/live/live-state';
import {
  camel,
  candidateQuality,
  NOT_AVAILABLE_YET,
  replaceBody,
  toReplaceOutcome,
  toTagValue,
  unavailable,
} from './adapter-common';
import { inboxArtworkUrl } from './artwork';
import { serverCapability } from './capabilities';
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
import { toInboxPlan, toPlan } from './plan';

/** The operations with no inbox route. */
const PENDING: MediaOp[] = ['check'];

// The tag and artwork routes need no server capability; trim and replace add theirs.
const CAPABILITIES: Omit<Capabilities, 'trim' | 'replace'> = {
  ...(Object.fromEntries(
    PENDING.map((op) => [op, { available: false, reason: NOT_AVAILABLE_YET }]),
  ) as Pick<Capabilities, 'check'>),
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
  private readonly live = inject(LiveState);
  // A staged file does not wait for iCloud (ADR-0018).
  private readonly caps = computed<Capabilities>(() => ({
    ...CAPABILITIES,
    trim: serverCapability(this.live.status(), ['trim']),
    replace: serverCapability(this.live.status(), ['replace']),
  }));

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
          sizeBytes: file.filesize,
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

  probe(target: MediaTarget, source: ReplaceSource): Observable<MediaQuality> {
    const path = pathOf(target);
    return defer(() =>
      from(
        inboxReplace({
          body: { path, ...replaceBody({ ...source, force: true }, true) },
          throwOnError: true,
        }),
      ).pipe(map((res) => candidateQuality(res.data as ReplacePlanOut))),
    );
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
  trim(
    target: MediaTarget,
    range: TrimRange,
    dryRun: boolean,
    token?: string,
  ): Observable<Plan | ApplyResult> {
    const path = pathOf(target);
    return defer(() =>
      from(
        inboxTrim({
          body: {
            path,
            startSeconds: range.startMs / 1000,
            endSeconds: range.endMs / 1000,
            dryRun,
            ...(token && { planToken: token }),
          },
          throwOnError: true,
        }),
      ).pipe(
        map((res) =>
          dryRun
            ? toPlan(res.data as PlanOut)
            : { jobId: (res.data as JobSubmitted).jobId },
        ),
      ),
    );
  }

  replace(t: MediaTarget, s: ReplaceSource, dryRun: true): Observable<Plan>;
  replace(
    t: MediaTarget,
    s: ReplaceSource,
    dryRun: false,
    token: string,
  ): Observable<ApplyResult>;
  replace(
    target: MediaTarget,
    source: ReplaceSource,
    dryRun: boolean,
    token?: string,
  ): Observable<Plan | ApplyResult> {
    const path = pathOf(target);
    return defer(() =>
      from(
        inboxReplace({
          body: { path, ...replaceBody(source, dryRun, token) },
          throwOnError: true,
        }),
      ).pipe(map((res) => toReplaceOutcome(res.data, dryRun))),
    );
  }
}
