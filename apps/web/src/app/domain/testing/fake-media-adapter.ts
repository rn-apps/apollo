import { computed, signal, Signal } from '@angular/core';
import { Observable, of, throwError } from 'rxjs';
import {
  Capabilities,
  FieldDescriptor,
  JobRef,
  MediaAdapter,
  MediaItem,
  MediaOp,
  MediaTarget,
  Plan,
  TagValues,
} from '../media/media';
import { encodeTarget } from '../media/target-codec';

export interface FakeMediaOptions {
  items?: MediaItem[];
  capabilities?: Partial<Capabilities>;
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

  const record = (
    op: string,
    target: MediaTarget,
    ...args: unknown[]
  ): void => {
    calls.push({ op, target, args });
  };
  const emptyPlan = (): Plan => ({
    items: [],
    refusals: [],
    token: `plan-${++planCount}`,
  });

  return {
    calls,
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
    saveTags(target, changes, dryRun) {
      record('saveTags', target, changes, dryRun);
      const found = items.get(encodeTarget(target));
      const before: TagValues = {};
      for (const key of Object.keys(changes)) {
        before[key] = found?.tags[key] ?? null;
      }
      const plan: Plan = {
        items: [{ target, before, after: changes }],
        refusals: [],
        token: `plan-${++planCount}`,
      };
      if (!dryRun && found) found.tags = { ...found.tags, ...changes };
      return of(plan);
    },
    cleanTags(target, dryRun) {
      record('cleanTags', target, dryRun);
      return of(emptyPlan());
    },
    trim(target, range, dryRun): Observable<Plan | JobRef> {
      record('trim', target, range, dryRun);
      return of(dryRun ? emptyPlan() : { jobId: `job-${++jobCount}` });
    },
    replace(target, source, dryRun): Observable<Plan | JobRef> {
      record('replace', target, source, dryRun);
      return of(dryRun ? emptyPlan() : { jobId: `job-${++jobCount}` });
    },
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
