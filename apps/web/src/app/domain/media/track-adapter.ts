import { computed, inject, Injectable, Signal } from '@angular/core';
import { defer, forkJoin, from, map, Observable, throwError } from 'rxjs';
import {
  ApplyOut,
  artworkDelete,
  artworkPut,
  cleanTagsCreate,
  JobSubmitted,
  PlanOut,
  replaceCreate,
  ReplacePlanOut,
  tracksCheck,
  tracksGet,
  tracksPatch,
  trimCreate,
} from '../../api/client';
import { LiveState } from '../../core/live/live-state';
import {
  camel,
  candidateQuality,
  replaceBody,
  toReplaceOutcome,
  toTagValue,
} from './adapter-common';
import { trackArtworkUrl } from './artwork';
import { artworkUrlCapability, mediaCapabilities } from './capabilities';
import { toCheck } from './check-issues';
import { TrackFields } from './fields';
import {
  ApplyResult,
  ArtworkSource,
  Capabilities,
  Capability,
  MediaAdapter,
  MediaItem,
  MediaQuality,
  MediaTarget,
  Plan,
  ReplaceSource,
  TagValues,
  TrimRange,
} from './media';
import { toPlan } from './plan';
import { TagsFromPath } from './tags-from-path';

const notATrack = <T>(): Observable<T> =>
  throwError(() => new Error('Songs opens library tracks only'));

/** A mutation route's answer: the plan on a dry run, else the batch. */
const toOutcome = (data: unknown, dryRun: boolean): Plan | ApplyResult =>
  dryRun ? toPlan(data as PlanOut) : { batchId: (data as ApplyOut).batchId };

/** Loads library tracks into the media editor and saves or cleans their tags. */
@Injectable()
export class TrackMediaAdapter implements MediaAdapter {
  private readonly fields = inject(TrackFields);
  private readonly live = inject(LiveState);
  private readonly pathTags = inject(TagsFromPath);
  private readonly caps = computed<Capabilities>(() =>
    mediaCapabilities(this.live.status()),
  );

  readonly artworkFromUrl = computed(() =>
    artworkUrlCapability(this.live.status()),
  );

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
    return defer(() => {
      if (target.kind !== 'track') return notATrack<Plan | ApplyResult>();
      const path = { track_id: target.id };
      return from(
        source === null
          ? artworkDelete({
              path,
              query: dryRun ? { dryRun } : { dryRun, planToken: token },
              throwOnError: true,
            })
          : artworkPut({
              path,
              body: dryRun
                ? { ...source, dryRun }
                : { ...source, dryRun, planToken: token },
              throwOnError: true,
            }),
      ).pipe(map((res) => toOutcome(res.data, dryRun)));
    });
  }

  load(target: MediaTarget): Observable<MediaItem> {
    if (target.kind !== 'track') return notATrack();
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
          path: track.path,
          title: track.title ?? '',
          artist: track.artist ?? '',
          fields,
          tags: Object.fromEntries(
            fields.map((d) => [d.key, toTagValue(record[camel(d.key)])]),
          ),
          check: { status: 'unchecked', issues: [] },
          artworkUrl: trackArtworkUrl(id, track.hasArtwork),
          audioUrl: `/v1/tracks/${id}/audio`,
          duration: track.length ?? null,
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

  check(target: MediaTarget): Observable<MediaItem['check']> {
    if (target.kind !== 'track') return notATrack();
    return from(
      tracksCheck({ path: { track_id: target.id }, throwOnError: true }),
    ).pipe(map((res) => toCheck(res.data)));
  }

  capabilities(target: MediaTarget): Signal<Capabilities> {
    void target;
    return this.caps;
  }

  probe(target: MediaTarget, source: ReplaceSource): Observable<MediaQuality> {
    return defer(() => {
      if (target.kind !== 'track') return notATrack<MediaQuality>();
      return from(
        replaceCreate({
          path: { track_id: target.id },
          body: replaceBody({ ...source, force: true }, true),
          throwOnError: true,
        }),
      ).pipe(map((res) => candidateQuality(res.data as ReplacePlanOut)));
    });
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
    return defer(() => {
      if (target.kind !== 'track') return notATrack<Plan | ApplyResult>();
      return from(
        tracksPatch({
          path: { track_id: target.id },
          body: dryRun
            ? { changes, dryRun }
            : { changes, dryRun, planToken: token },
          throwOnError: true,
        }),
      ).pipe(map((res) => toOutcome(res.data, dryRun)));
    });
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
    return defer(() => {
      if (target.kind !== 'track') return notATrack<Plan | ApplyResult>();
      return from(
        cleanTagsCreate({
          path: { track_id: target.id },
          body: dryRun ? { dryRun } : { dryRun, planToken: token },
          throwOnError: true,
        }),
      ).pipe(map((res) => toOutcome(res.data, dryRun)));
    });
  }

  tagsFromPath(t: MediaTarget, dryRun: true): Observable<Plan>;
  tagsFromPath(
    t: MediaTarget,
    dryRun: false,
    token: string,
  ): Observable<ApplyResult>;
  tagsFromPath(
    target: MediaTarget,
    dryRun: boolean,
    token = '',
  ): Observable<Plan | ApplyResult> {
    return defer(() => {
      if (target.kind !== 'track') return notATrack<Plan | ApplyResult>();
      return dryRun
        ? this.pathTags.preview([target.id])
        : this.pathTags.apply(token);
    });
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
    return defer(() => {
      if (target.kind !== 'track') return notATrack<Plan | ApplyResult>();
      return from(
        trimCreate({
          path: { track_id: target.id },
          body: {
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
      );
    });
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
    return defer(() => {
      if (target.kind !== 'track') return notATrack<Plan | ApplyResult>();
      return from(
        replaceCreate({
          path: { track_id: target.id },
          body: replaceBody(source, dryRun, token),
          throwOnError: true,
        }),
      ).pipe(map((res) => toReplaceOutcome(res.data, dryRun)));
    });
  }
}
