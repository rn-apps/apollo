import { provideHttpClient } from '@angular/common/http';
import {
  HttpTestingController,
  provideHttpClientTesting,
} from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { ApplicationInitStatus, signal } from '@angular/core';
import { provideApiClient } from '../../core/api-client';
import type { StatusFrame } from '../../core/live/frames';
import { LiveState } from '../../core/live/live-state';
import { WAITING_FOR_API } from './capabilities';
import { ApplyResult, MediaItem, Plan } from './media';
import { NOT_AVAILABLE_YET, TrackMediaAdapter } from './track-adapter';

const status = signal<StatusFrame | null>(null);

const statusWith = (
  available: boolean,
  reason: string | null,
): StatusFrame => ({
  worker: { state: 'running', held: 0 },
  capabilities: { library_mutation: { available, reason } },
});

const descriptor = (name: string, kind: string, order: number) => ({
  name,
  label: name,
  kind,
  group: 'identity',
  order,
});

describe('track adapter', () => {
  const target = { kind: 'track', id: 7 } as const;
  const tick = () => new Promise((r) => setTimeout(r));

  const create = async () => {
    TestBed.configureTestingModule({
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        ...provideApiClient(),
        { provide: LiveState, useValue: { status } },
        TrackMediaAdapter,
      ],
    });
    await TestBed.inject(ApplicationInitStatus).donePromise;
    return {
      http: TestBed.inject(HttpTestingController),
      adapter: TestBed.inject(TrackMediaAdapter),
    };
  };

  beforeEach(() => status.set(null));

  it('S5.1.3: adapter load only', async () => {
    const { http, adapter } = await create();
    let loaded: MediaItem | undefined;
    adapter.load(target).subscribe((i) => (loaded = i));
    await new Promise((r) => setTimeout(r));
    http
      .expectOne((r) => r.url.endsWith('/v1/tracks/7'))
      .flush({
        id: 7,
        path: '/m/7.mp3',
        title: 'T',
        artist: 'A',
        genres: ['Jazz'],
        legacyId: 'L1',
        comp: true,
        bitrate: 320000,
        samplerate: 44100,
        format: 'MP3',
      });
    http
      .expectOne((r) => r.url.includes('/v1/fields'))
      .flush({
        items: [
          descriptor('title', 'text', 1),
          descriptor('genres', 'list', 2),
          descriptor('legacy_id', 'text', 3),
          descriptor('comp', 'boolean', 4),
        ],
      });
    await new Promise((r) => setTimeout(r));
    expect(loaded?.fields.map((f) => f.key)).toEqual([
      'title',
      'genres',
      'legacy_id',
      'comp',
    ]);
    expect(loaded?.tags).toEqual({
      title: 'T',
      genres: ['Jazz'],
      legacy_id: 'L1',
      comp: true,
    });
    expect(loaded?.path).toBe('/m/7.mp3');
    expect(loaded?.audioUrl).toBe('/v1/tracks/7/audio');
    expect(loaded?.artworkUrl).toBe('/v1/tracks/7/artwork');
    expect(loaded?.quality.bitrateKbps).toBe(320);
    const caps = adapter.capabilities(target)();
    expect(Object.keys(caps)).toHaveLength(6);
    for (const op of ['artwork', 'trim', 'replace', 'check'] as const) {
      expect(caps[op]).toEqual({ available: false, reason: NOT_AVAILABLE_YET });
    }
    expect(caps.tags).toEqual({ available: false, reason: WAITING_FOR_API });
    expect(caps.clean).toEqual({ available: false, reason: WAITING_FOR_API });
    let error: Error | undefined;
    adapter
      .trim(target, { startMs: 0, endMs: 1 }, true)
      .subscribe({ error: (e) => (error = e) });
    expect(error?.message).toBe('Not available yet');
    http.verify();
  });

  it('S6.1.3: preview', async () => {
    const { http, adapter } = await create();
    let plan: Plan | undefined;
    adapter.saveTags(target, { album: 'Y' }, true).subscribe((p) => (plan = p));
    await tick();
    const req = http.expectOne((r) => r.url.endsWith('/v1/tracks/7'));
    expect(req.request.method).toBe('PATCH');
    expect(req.request.body).toEqual({
      changes: { album: 'Y' },
      dryRun: true,
    });
    req.flush({
      affected: 1,
      truncated: false,
      planToken: 'tok',
      refusals: [],
      items: [
        {
          id: 7,
          path: '/m/7.mp3',
          before: { album: 'X' },
          after: { album: 'Y' },
          relocation: null,
        },
      ],
    });
    await tick();
    expect(plan).toEqual({
      token: 'tok',
      refusals: [],
      items: [
        {
          target,
          before: { album: 'X' },
          after: { album: 'Y' },
          relocation: null,
        },
      ],
    });
    http.verify();
  });

  it('S6.1.3: apply', async () => {
    const { http, adapter } = await create();
    let result: ApplyResult | undefined;
    adapter
      .saveTags(target, { album: 'Y' }, false, 'tok')
      .subscribe((r) => (result = r));
    await tick();
    const req = http.expectOne((r) => r.url.endsWith('/v1/tracks/7'));
    expect(req.request.method).toBe('PATCH');
    expect(req.request.body).toEqual({
      changes: { album: 'Y' },
      dryRun: false,
      planToken: 'tok',
    });
    req.flush({ batchId: 'b1', track: { id: 7, path: '/m/7.mp3' } });
    await tick();
    expect(result).toEqual({ batchId: 'b1' });
    http.verify();
  });

  it('S6.1.3: capability', async () => {
    const { adapter } = await create();
    const reason = 'iCloud Sync Library is active';
    status.set(statusWith(false, reason));
    const caps = adapter.capabilities(target);
    expect(caps().tags).toEqual({ available: false, reason });
    status.set(statusWith(true, null));
    expect(caps().tags).toEqual({ available: true });
    expect(caps().trim).toEqual({
      available: false,
      reason: NOT_AVAILABLE_YET,
    });
  });
  it('S4.1.6: duration and probe', async () => {
    const { http, adapter } = await create();
    let loaded: MediaItem | undefined;
    adapter.load(target).subscribe((i) => (loaded = i));
    await tick();
    http
      .expectOne((r) => r.url.endsWith('/v1/tracks/7'))
      .flush({ id: 7, path: '/m/7.mp3', length: 225.4 });
    http.expectOne((r) => r.url.includes('/v1/fields')).flush({ items: [] });
    await tick();
    expect(loaded?.duration).toBe(225.4);
    let error: Error | undefined;
    adapter
      .probe(target, { path: '/in/x.flac' })
      .subscribe({ error: (e) => (error = e) });
    expect(error?.message).toBe(NOT_AVAILABLE_YET);
    http.verify();
  });

  it('S6.4.2: adapter', async () => {
    const { http, adapter } = await create();
    let plan: Plan | undefined;
    adapter.cleanTags(target, true).subscribe((p) => (plan = p));
    await tick();
    const preview = http.expectOne((r) =>
      r.url.endsWith('/v1/tracks/7/clean-tags'),
    );
    expect(preview.request.method).toBe('POST');
    expect(preview.request.body).toEqual({ dryRun: true });
    preview.flush({
      affected: 1,
      truncated: false,
      planToken: 'tok',
      refusals: [],
      items: [
        {
          id: 7,
          path: '/m/7.mp3',
          before: { 'TXXX:junk': 'x' },
          after: { 'TXXX:junk': null },
          relocation: null,
        },
      ],
    });
    await tick();
    expect(plan?.token).toBe('tok');
    expect(plan?.items).toEqual([
      {
        target,
        before: { 'TXXX:junk': 'x' },
        after: { 'TXXX:junk': null },
        relocation: null,
      },
    ]);

    let result: ApplyResult | undefined;
    adapter.cleanTags(target, false, 'tok').subscribe((r) => (result = r));
    await tick();
    const apply = http.expectOne((r) =>
      r.url.endsWith('/v1/tracks/7/clean-tags'),
    );
    expect(apply.request.method).toBe('POST');
    expect(apply.request.body).toEqual({ dryRun: false, planToken: 'tok' });
    apply.flush({ batchId: 'b1', track: { id: 7, path: '/m/7.mp3' } });
    await tick();
    expect(result).toEqual({ batchId: 'b1' });
    http.verify();
  });

  it('S6.4.2: capability', async () => {
    const { adapter } = await create();
    const reason = 'iCloud Sync Library is active';
    status.set(statusWith(false, reason));
    const caps = adapter.capabilities(target);
    expect(caps().clean).toEqual({ available: false, reason });
    status.set(statusWith(true, null));
    expect(caps().clean).toEqual({ available: true });
  });
});
