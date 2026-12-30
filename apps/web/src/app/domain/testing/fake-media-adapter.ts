import { computed, signal, Signal } from '@angular/core';
import { Observable, of, throwError } from 'rxjs';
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
  Plan,
  ReplaceSource,
  TagValues,
  TrimRange,
} from '../media/media';
import { encodeTarget } from '../media/target-codec';

export interface FakeMediaOptions {
  items?: MediaItem[];
  capabilities?: Partial<Capabilities>;
  /** The tags the path implies; default `{}`. */
  pathTags?: TagValues;
  /** What `probe` answers; default a 900 kbps, 96 kHz FLAC. */
  probe?: Observable<MediaQuality>;
  /** Whether artwork may come from a URL; default available. */
  artworkFromUrl?: Capability;
}

export interface FakeMediaAdapter extends MediaAdapter {
  /** Every call in order, e.g. { op: 'saveTags', target, args: [changes, true] }. */
  readonly calls: { op: string; target: MediaTarget; args: unknown[] }[];
  /** Replace the capabilities the adapter reports; its signals update. */
  setCapabilities(capabilities: Partial<Capabilities>): void;
}

const OPS: MediaOp[] = ['tags', 'clean', 'artwork', 'trim', 'replace', 'check'];

function allAvailable(): Capabilities {
  return Object.fromEntries(
    OPS.map((op) => [op, { available: true }]),
  ) as Capabilities;
}

function fields(): FieldDescriptor[] {
  return [
    { key: 'title', label: 'Title', kind: 'text' },
    { key: 'artist', label: 'Artist', kind: 'text' },
    { key: 'album', label: 'Album', kind: 'text' },
    { key: 'year', label: 'Year', kind: 'number' },
    { key: 'genres', label: 'Genres', kind: 'list' },
  ];
}

function item(target: MediaTarget, title: string, artist: string): MediaItem {
  return {
    target,
    path:
      target.kind === 'inbox'
        ? target.path
        : `/music/${artist}/Kind of Blue/${title}.flac`,
    title,
    artist,
    tags: {
      title,
      artist,
      album: 'Kind of Blue',
      year: 1958,
      genres: ['Jazz'],
    },
    fields: fields(),
    check: { status: 'ok', issues: [] },
    artworkUrl: null,
    audioUrl: `/audio/${encodeTarget(target)}`,
    duration: 225,
    quality: { format: 'FLAC', bitrateKbps: null, sampleRateHz: 44100 },
  };
}

export function fakeItems(): MediaItem[] {
  return [
    item({ kind: 'track', id: 42 }, 'So What', 'Miles Davis'),
    item({ kind: 'inbox', path: 'Artist/Album/01 x.flac' }, 'x', 'Artist'),
  ];
}

export function createFakeMediaAdapter(
  options: FakeMediaOptions = {},
): FakeMediaAdapter {
  const items = new Map<string, MediaItem>(
    (options.items ?? fakeItems()).map((i) => [
      encodeTarget(i.target),
      structuredClone(i),
    ]),
  );
  const caps = signal<Capabilities>({
    ...allAvailable(),
    ...options.capabilities,
  });
  const shared: Signal<Capabilities> = computed(() => caps());
  const calls: FakeMediaAdapter['calls'] = [];
  let planCount = 0;
  let jobCount = 0;
  let batchCount = 0;

  const record = (
    op: string,
    target: MediaTarget,
    ...args: unknown[]
  ): void => {
    calls.push({ op, target, args });
  };
  const onePlan = (
    target: MediaTarget,
    before: TagValues,
    after: TagValues,
  ): Plan => ({
    items: [{ target, before, after }],
    refusals: [],
    token: `plan-${++planCount}`,
  });

  function saveTags(
    target: MediaTarget,
    changes: TagValues,
    dryRun: true,
  ): Observable<Plan>;
  function saveTags(
    target: MediaTarget,
    changes: TagValues,
    dryRun: false,
    token: string,
  ): Observable<ApplyResult>;
  function saveTags(
    target: MediaTarget,
    changes: TagValues,
    dryRun: boolean,
    token?: string,
  ): Observable<Plan | ApplyResult> {
    record('saveTags', target, changes, dryRun, ...(dryRun ? [] : [token]));
    const found = items.get(encodeTarget(target));
    if (!dryRun) {
      if (found) found.tags = { ...found.tags, ...changes };
      return of({ batchId: `batch-${++batchCount}` });
    }
    const before: TagValues = {};
    for (const key of Object.keys(changes)) {
      before[key] = found?.tags[key] ?? null;
    }
    return of({
      items: [{ target, before, after: changes }],
      refusals: [],
      token: `plan-${++planCount}`,
    });
  }

  function cleanTags(target: MediaTarget, dryRun: true): Observable<Plan>;
  function cleanTags(
    target: MediaTarget,
    dryRun: false,
    token: string,
  ): Observable<ApplyResult>;
  function cleanTags(
    target: MediaTarget,
    dryRun: boolean,
    token?: string,
  ): Observable<Plan | ApplyResult> {
    record('cleanTags', target, dryRun, ...(dryRun ? [] : [token]));
    const found = items.get(encodeTarget(target));
    const dirty = Object.entries(found?.tags ?? {}).filter(
      ([, v]) => typeof v === 'string' && v.trim() !== v,
    ) as [string, string][];
    if (!dryRun) {
      if (found) {
        found.tags = {
          ...found.tags,
          ...Object.fromEntries(dirty.map(([k, v]) => [k, v.trim()])),
        };
      }
      return of({ batchId: `batch-${++batchCount}` });
    }
    return of({
      items:
        dirty.length === 0
          ? []
          : [
              {
                target,
                before: Object.fromEntries(dirty),
                after: Object.fromEntries(dirty.map(([k, v]) => [k, v.trim()])),
              },
            ],
      refusals: [],
      token: `plan-${++planCount}`,
    });
  }

  function tagsFromPath(target: MediaTarget, dryRun: true): Observable<Plan>;
  function tagsFromPath(
    target: MediaTarget,
    dryRun: false,
    token: string,
  ): Observable<ApplyResult>;
  function tagsFromPath(
    target: MediaTarget,
    dryRun: boolean,
    token?: string,
  ): Observable<Plan | ApplyResult> {
    record('tagsFromPath', target, dryRun, ...(dryRun ? [] : [token]));
    const found = items.get(encodeTarget(target));
    const pathTags = options.pathTags ?? {};
    if (!dryRun) {
      if (found) found.tags = { ...found.tags, ...pathTags };
      return of({ batchId: `batch-${++batchCount}` });
    }
    const before: TagValues = {};
    for (const key of Object.keys(pathTags)) {
      before[key] = found?.tags[key] ?? null;
    }
    return of({
      items:
        Object.keys(pathTags).length === 0
          ? []
          : [{ target, before, after: pathTags }],
      refusals: [],
      token: `plan-${++planCount}`,
    });
  }

  function trim(
    target: MediaTarget,
    range: TrimRange,
    dryRun: true,
  ): Observable<Plan>;
  function trim(
    target: MediaTarget,
    range: TrimRange,
    dryRun: false,
    token: string,
  ): Observable<ApplyResult>;
  function trim(
    target: MediaTarget,
    range: TrimRange,
    dryRun: boolean,
    token?: string,
  ): Observable<Plan | ApplyResult> {
    record('trim', target, range, dryRun, ...(dryRun ? [] : [token]));
    return of(
      dryRun
        ? onePlan(
            target,
            { length: 225 },
            { length: (range.endMs - range.startMs) / 1000 },
          )
        : { jobId: `job-${++jobCount}` },
    );
  }

  function replace(
    target: MediaTarget,
    source: ReplaceSource,
    dryRun: true,
  ): Observable<Plan>;
  function replace(
    target: MediaTarget,
    source: ReplaceSource,
    dryRun: false,
    token: string,
  ): Observable<ApplyResult>;
  function replace(
    target: MediaTarget,
    source: ReplaceSource,
    dryRun: boolean,
    token?: string,
  ): Observable<Plan | ApplyResult> {
    record('replace', target, source, dryRun, ...(dryRun ? [] : [token]));
    return of(
      dryRun
        ? onePlan(
            target,
            { source: null },
            { source: 'path' in source ? source.path : source.url },
          )
        : { jobId: `job-${++jobCount}` },
    );
  }

  function setArtwork(
    target: MediaTarget,
    source: ArtworkSource,
    dryRun: true,
  ): Observable<Plan>;
  function setArtwork(
    target: MediaTarget,
    source: ArtworkSource,
    dryRun: false,
    token: string,
  ): Observable<ApplyResult>;
  function setArtwork(
    target: MediaTarget,
    source: ArtworkSource,
    dryRun: boolean,
    token?: string,
  ): Observable<Plan | ApplyResult> {
    record('setArtwork', target, source, dryRun, ...(dryRun ? [] : [token]));
    return of(
      dryRun
        ? onePlan(
            target,
            { artwork: 'old' },
            { artwork: source === null ? null : 'new' },
          )
        : { batchId: `batch-${++batchCount}` },
    );
  }

  return {
    calls,
    artworkFromUrl: signal<Capability>(
      options.artworkFromUrl ?? { available: true },
    ).asReadonly(),
    setArtwork,
    setCapabilities(capabilities) {
      caps.update((c) => ({ ...c, ...capabilities }));
    },
    load(target) {
      record('load', target);
      const key = encodeTarget(target);
      const found = items.get(key);
      return found
        ? of(structuredClone(found))
        : throwError(() => new Error(`not found: ${key}`));
    },
    capabilities(target) {
      record('capabilities', target);
      return shared;
    },
    probe(target, source) {
      record('probe', target, source);
      return (
        options.probe ??
        of({ format: 'FLAC', bitrateKbps: 900, sampleRateHz: 96000 })
      );
    },
    saveTags,
    cleanTags,
    tagsFromPath,
    trim,
    replace,
  };
}

export function fakeAdapters(
  options: FakeMediaOptions = {},
): Record<MediaTarget['kind'], FakeMediaAdapter> {
  return {
    track: createFakeMediaAdapter(options),
    inbox: createFakeMediaAdapter({
      ...options,
      capabilities: {
        ...options.capabilities,
        replace: {
          available: false,
          reason: 'Replace works on library tracks only.',
        },
      },
    }),
  };
}
