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
import { TrackMediaAdapter } from './track-adapter';

const status = signal<StatusFrame | null>(null);

const statusWith = (
  available: boolean,
  reason: string | null,
): StatusFrame => ({
  worker: { state: 'running', held: 0 },
  capabilities: {
    library_mutation: { available, reason },
    trim: { available, reason },
    artwork_url: { available, reason },
  },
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
    expect(caps.check).toEqual({ available: true });
    expect(caps.tags).toEqual({ available: false, reason: WAITING_FOR_API });
    expect(caps.clean).toEqual({ available: false, reason: WAITING_FOR_API });
    expect(caps.artwork).toEqual({
      available: false,
      reason: WAITING_FOR_API,
    });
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
    expect(caps().artwork).toEqual({ available: true });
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

  const planOut = {
    affected: 1,
    truncated: false,
    planToken: 'tok',
    refusals: [],
    items: [
      {
        id: 7,
        path: '/m/7.mp3',
        before: { artwork: null },
        after: { artwork: 'image/png' },
        relocation: null,
      },
    ],
  };
  const mapped: Plan = {
    token: 'tok',
    refusals: [],
    items: [
      {
        target,
        before: { artwork: null },
        after: { artwork: 'image/png' },
        relocation: null,
      },
    ],
  };
  const artwork = (r: { url: string }) =>
    r.url.split('?')[0].endsWith('/v1/tracks/7/artwork');

  it('S7.1.2: replace', async () => {
    const { http, adapter } = await create();
    const file = new File(['x'], 'cover.png', { type: 'image/png' });
    let plan: Plan | undefined;
    adapter.setArtwork(target, { file }, true).subscribe((p) => (plan = p));
    await tick();
    const preview = http.expectOne(artwork);
    expect(preview.request.method).toBe('PUT');
    const sent = preview.request.body as FormData;
    expect(sent).toBeInstanceOf(FormData);
    expect(sent.get('file')).toBe(file);
    expect(sent.get('dryRun')).toBe('true');
    expect(sent.has('planToken')).toBe(false);
    preview.flush(planOut);
    await tick();
    expect(plan).toEqual(mapped);

    let result: ApplyResult | undefined;
    adapter
      .setArtwork(target, { file }, false, 'tok')
      .subscribe((r) => (result = r));
    await tick();
    const apply = http.expectOne(artwork);
    expect(apply.request.method).toBe('PUT');
    const applied = apply.request.body as FormData;
    expect(applied.get('file')).toBe(file);
    expect(applied.get('dryRun')).toBe('false');
    expect(applied.get('planToken')).toBe('tok');
    apply.flush({ batchId: 'b1', track: { id: 7, path: '/m/7.mp3' } });
    await tick();
    expect(result).toEqual({ batchId: 'b1' });
    http.verify();
  });

  it('S7.1.2: url and remove', async () => {
    const { http, adapter } = await create();
    const url = 'https://example.com/cover.png';
    adapter.setArtwork(target, { url }, true).subscribe();
    await tick();
    const put = http.expectOne(artwork);
    expect(put.request.method).toBe('PUT');
    expect((put.request.body as FormData).get('url')).toBe(url);
    put.flush(planOut);

    let plan: Plan | undefined;
    adapter.setArtwork(target, null, true).subscribe((p) => (plan = p));
    await tick();
    const preview = http.expectOne(artwork);
    expect(preview.request.method).toBe('DELETE');
    expect(preview.request.urlWithParams).toMatch(/artwork\?dryRun=true$/);
    preview.flush(planOut);
    await tick();
    expect(plan).toEqual(mapped);

    let result: ApplyResult | undefined;
    adapter
      .setArtwork(target, null, false, 'tok')
      .subscribe((r) => (result = r));
    await tick();
    const apply = http.expectOne(artwork);
    expect(apply.request.method).toBe('DELETE');
    expect(apply.request.urlWithParams).toMatch(
      /artwork\?dryRun=false&planToken=tok$/,
    );
    apply.flush({ batchId: 'b2', track: { id: 7, path: '/m/7.mp3' } });
    await tick();
    expect(result).toEqual({ batchId: 'b2' });
    http.verify();
  });

  it('S7.1.2: capability', async () => {
    const { adapter } = await create();
    const reason = 'iCloud Sync Library is active';
    const caps = adapter.capabilities(target);
    status.set(statusWith(false, reason));
    expect(caps().artwork).toEqual({ available: false, reason });
    expect(adapter.artworkFromUrl()).toEqual({ available: false, reason });
    status.set(statusWith(true, null));
    expect(caps().artwork).toEqual({ available: true });
    expect(adapter.artworkFromUrl()).toEqual({ available: true });
  });

  it('S10.1.2: track', async () => {
    const { http, adapter } = await create();
    const range = { startMs: 10000, endMs: 180000 };
    let plan: Plan | undefined;
    adapter.trim(target, range, true).subscribe((p) => (plan = p));
    await tick();
    const preview = http.expectOne('/v1/tracks/7/trim');
    expect(preview.request.method).toBe('POST');
    expect(preview.request.body).toEqual({
      startSeconds: 10,
      endSeconds: 180,
      dryRun: true,
    });
    preview.flush(planOut);
    await tick();
    expect(plan).toEqual(mapped);

    let result: ApplyResult | undefined;
    adapter.trim(target, range, false, 'tok').subscribe((r) => (result = r));
    await tick();
    const apply = http.expectOne('/v1/tracks/7/trim');
    expect(apply.request.body).toEqual({
      startSeconds: 10,
      endSeconds: 180,
      dryRun: false,
      planToken: 'tok',
    });
    apply.flush({ jobId: 'j1' });
    await tick();
    expect(result).toEqual({ jobId: 'j1' });
    http.verify();
  });

  it('S10.1.2: capability', async () => {
    const { adapter } = await create();
    const reason = 'iCloud Sync Library is active';
    const caps = adapter.capabilities(target);
    status.set(statusWith(false, reason));
    expect(caps().trim).toEqual({ available: false, reason });
    status.set(statusWith(true, null));
    expect(caps().trim).toEqual({ available: true });
  });

  const candidate = {
    bitdepth: 24,
    bitrate: 900400,
    channels: 2,
    format: 'FLAC',
    length: 200,
    samplerate: 96000,
  };
  const replaceOut = { ...planOut, candidate };

  it('S10.2.2: track', async () => {
    const { http, adapter } = await create();
    const sources = [
      [{ path: '/in/x.flac' }, { sourcePath: '/in/x.flac' }],
      [{ url: 'https://host/x' }, { sourceUrl: 'https://host/x' }],
    ] as const;
    for (const [source, sent] of sources) {
      let plan: Plan | undefined;
      adapter.replace(target, source, true).subscribe((p) => (plan = p));
      await tick();
      const preview = http.expectOne('/v1/tracks/7/replace');
      expect(preview.request.method).toBe('POST');
      expect(preview.request.body).toEqual({
        ...sent,
        force: false,
        dryRun: true,
      });
      preview.flush(replaceOut);
      await tick();
      expect(plan).toEqual(mapped);

      let result: ApplyResult | undefined;
      adapter
        .replace(target, { ...source, force: true }, false, 'tok')
        .subscribe((r) => (result = r));
      await tick();
      const apply = http.expectOne('/v1/tracks/7/replace');
      expect(apply.request.body).toEqual({
        ...sent,
        force: true,
        dryRun: false,
        planToken: 'tok',
      });
      apply.flush({ jobId: 'j1' });
      await tick();
      expect(result).toEqual({ jobId: 'j1' });
    }
    http.verify();
  });

  it('S10.2.2: quality', async () => {
    const { http, adapter } = await create();
    const answers: unknown[] = [];
    adapter
      .probe(target, { path: '/in/x.flac' })
      .subscribe((q) => answers.push(q));
    await tick();
    const file = http.expectOne('/v1/tracks/7/replace');
    expect(file.request.body).toEqual({
      sourcePath: '/in/x.flac',
      force: true,
      dryRun: true,
    });
    file.flush(replaceOut);
    await tick();
    adapter
      .probe(target, { url: 'https://host/x' })
      .subscribe((q) => answers.push(q));
    await tick();
    http
      .expectOne('/v1/tracks/7/replace')
      .flush({ ...planOut, candidate: null });
    await tick();
    expect(answers).toEqual([
      { format: 'FLAC', bitrateKbps: 900, sampleRateHz: 96000 },
      { format: '', bitrateKbps: null, sampleRateHz: null },
    ]);
    http.verify();
  });

  it('S10.2.2: capability', async () => {
    const { adapter } = await create();
    const reason = 'No ffprobe';
    const caps = adapter.capabilities(target);
    expect(caps().replace).toEqual({
      available: false,
      reason: WAITING_FOR_API,
    });
    status.set({
      ...statusWith(true, null),
      capabilities: {
        ...statusWith(true, null).capabilities,
        replace: { available: false, reason },
      },
    });
    expect(caps().replace).toEqual({ available: false, reason });
    status.set({
      ...statusWith(true, null),
      capabilities: {
        ...statusWith(true, null).capabilities,
        replace: { available: true, reason: null },
      },
    });
    expect(caps().replace).toEqual({ available: true });
  });
});
