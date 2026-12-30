import { provideHttpClient } from '@angular/common/http';
import {
  HttpTestingController,
  provideHttpClientTesting,
} from '@angular/common/http/testing';
import { ApplicationInitStatus, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { firstValueFrom, Observable } from 'rxjs';
import type { CheckOut, InboxPlanOut } from '../../api/client';
import { provideApiClient } from '../../core/api-client';
import type { StatusFrame } from '../../core/live/frames';
import { LiveState } from '../../core/live/live-state';
import { WAITING_FOR_API } from './capabilities';
import { InboxMediaAdapter } from './inbox-adapter';
import { MediaItem, MediaTarget } from './media';

const PATH = 'new in/#1 & 2.mp3';
const ENCODED = 'new%20in%2F%231%20%26%202.mp3';
const target: MediaTarget = { kind: 'inbox', path: PATH };

const descriptor = (name: string, label: string) => ({
  name,
  label,
  kind: 'text',
  group: 'identity',
  order: 1,
});

const status = signal<StatusFrame | null>(null);

const create = async () => {
  TestBed.configureTestingModule({
    providers: [
      provideHttpClient(),
      provideHttpClientTesting(),
      ...provideApiClient(),
      { provide: LiveState, useValue: { status } },
      InboxMediaAdapter,
    ],
  });
  await TestBed.inject(ApplicationInitStatus).donePromise;
  return {
    http: TestBed.inject(HttpTestingController),
    adapter: TestBed.inject(InboxMediaAdapter),
  };
};

const tick = () => new Promise((r) => setTimeout(r));

describe('inbox adapter', () => {
  beforeEach(() => status.set(null));

  it('S8.1.3: load', async () => {
    const { http, adapter } = await create();
    let first = true;
    const load = async (check: CheckOut, extra: Record<string, unknown>) => {
      let loaded: MediaItem | undefined;
      adapter.load(target).subscribe((i) => (loaded = i));
      await tick();
      const probe = http.expectOne((r) => r.url.includes('/v1/inbox/probe'));
      const url = probe.request.urlWithParams;
      expect(url).not.toContain('#');
      expect(new URL(url, 'http://x').searchParams.get('path')).toBe(PATH);
      probe.flush({
        path: PATH,
        name: '#1 & 2.mp3',
        filesize: 1,
        mtime: 1,
        check,
        ...extra,
      });
      if (first) {
        first = false;
        http
          .expectOne((r) => r.url.includes('/v1/fields'))
          .flush({
            items: [
              descriptor('title', 'Title'),
              descriptor('language', 'Language'),
              descriptor('albumartist', 'Album artist'),
              descriptor('mood', 'Mood'),
            ],
          });
      }
      await tick();
      return loaded as MediaItem;
    };

    const ready = await load(
      { state: 'ready', missing: [], leftovers: ['TXXX'] },
      {
        title: 'T',
        artist: 'A',
        language: 'eng',
        hasArtwork: true,
        format: 'MP3',
        bitrate: 320000,
        length: 12,
      },
    );
    expect(ready.check).toEqual({
      status: 'ok',
      state: 'ready',
      issues: [],
    });
    expect(ready.path).toBe(PATH);
    expect(ready.title).toBe('T');
    expect(ready.fields.map((f) => f.key)).toEqual([
      'title',
      'language',
      'albumartist',
    ]);
    expect(ready.tags).toEqual({
      title: 'T',
      language: 'eng',
      albumartist: null,
    });
    expect(ready.audioUrl).toBe(`/v1/inbox/audio?path=${ENCODED}`);
    expect(ready.artworkUrl).toBe(`/v1/inbox/artwork?path=${ENCODED}`);
    expect(ready.duration).toBe(12);
    expect(ready.quality).toEqual({
      format: 'MP3',
      bitrateKbps: 320,
      sampleRateHz: null,
    });

    const needs = await load(
      {
        state: 'needs-tags',
        missing: ['language', 'albumartist'],
        leftovers: [],
      },
      { hasArtwork: false },
    );
    expect(needs.title).toBe('');
    expect(needs.artworkUrl).toBeNull();
    expect(needs.check).toEqual({
      status: 'warning',
      state: 'needs-tags',
      issues: [
        {
          code: 'missing-tag',
          field: 'language',
          label: 'Language',
          message: 'Language is missing',
        },
        {
          code: 'missing-tag',
          field: 'albumartist',
          label: 'Album artist',
          message: 'Album artist is missing',
        },
      ],
    });

    const bad = await load(
      { state: 'unreadable', missing: [], leftovers: [] },
      { error: 'not audio' },
    );
    expect(bad.check).toEqual({
      status: 'error',
      state: 'unreadable',
      issues: [{ code: 'unreadable', message: 'not audio' }],
    });
    http.verify();
  });

  it('S2.9.3: staged files', async () => {
    const { http, adapter } = await create();
    let loaded: MediaItem | undefined;
    adapter.load(target).subscribe((i) => (loaded = i));
    await tick();
    http
      .expectOne((r) => r.url.includes('/v1/inbox/probe'))
      .flush({
        path: PATH,
        name: 'x.mp3',
        filesize: 1,
        mtime: 1,
        check: { state: 'ready', missing: [], leftovers: [] },
      });
    http
      .expectOne((r) => r.url.includes('/v1/fields'))
      .flush({
        items: [{ ...descriptor('title', 'Title'), affectsPath: true }],
      });
    await tick();
    expect(loaded?.fields.map((f) => f.key)).toEqual(['title']);
    expect(loaded?.fields.some((f) => f.affectsPath)).toBe(false);
    http.verify();
  });

  it('S8.1.3: unavailable', async () => {
    const { http, adapter } = await create();
    const caps = adapter.capabilities(target)();
    expect(Object.keys(caps).sort()).toEqual([
      'artwork',
      'check',
      'clean',
      'replace',
      'tags',
      'trim',
    ]);
    expect(caps.artwork).toEqual({ available: true });
    expect(caps.check).toEqual({
      available: false,
      reason: 'Not available yet',
    });
    const calls: Observable<unknown>[] = [adapter.tagsFromPath(target, true)];
    for (const call of calls) {
      await expect(firstValueFrom(call)).rejects.toThrow('Not available yet');
    }
    http.verify();
  });

  const planOut: InboxPlanOut = {
    affected: 2,
    truncated: true,
    planToken: 'tok',
    items: [
      {
        target: `inbox:${PATH}`,
        path: PATH,
        before: { title: 'T' },
        after: { title: 'U' },
      },
    ],
    refusals: [
      { target: 'inbox:other/x.mp3', code: 'unreadable', message: 'No' },
    ],
  };
  const plan = {
    token: 'tok',
    affected: 2,
    truncated: true,
    items: [{ target, before: { title: 'T' }, after: { title: 'U' } }],
    refusals: [
      {
        target: { kind: 'inbox', path: 'other/x.mp3' },
        code: 'unreadable',
        message: 'No',
      },
    ],
  };

  it('S8.2.3: save', async () => {
    const { http, adapter } = await create();
    const changes = { title: 'U' };
    const preview = firstValueFrom(adapter.saveTags(target, changes, true));
    await tick();
    const dry = http.expectOne('/v1/inbox/edit');
    expect(dry.request.method).toBe('POST');
    expect(dry.request.body).toEqual({ path: PATH, changes, dryRun: true });
    dry.flush(planOut);
    expect(await preview).toEqual(plan);

    const applied = firstValueFrom(
      adapter.saveTags(target, changes, false, 'tok'),
    );
    await tick();
    const apply = http.expectOne('/v1/inbox/edit');
    expect(apply.request.body).toEqual({
      path: PATH,
      changes,
      dryRun: false,
      planToken: 'tok',
    });
    apply.flush({ batchId: 'b1' });
    expect(await applied).toEqual({ batchId: 'b1' });
    http.verify();
  });

  it('S8.2.3: clean', async () => {
    const { http, adapter } = await create();
    const preview = firstValueFrom(adapter.cleanTags(target, true));
    await tick();
    const dry = http.expectOne('/v1/inbox/clean-tags');
    expect(dry.request.method).toBe('POST');
    expect(dry.request.body).toEqual({ path: PATH, dryRun: true });
    dry.flush(planOut);
    expect(await preview).toEqual(plan);

    const applied = firstValueFrom(adapter.cleanTags(target, false, 'tok'));
    await tick();
    const apply = http.expectOne('/v1/inbox/clean-tags');
    expect(apply.request.body).toEqual({
      path: PATH,
      dryRun: false,
      planToken: 'tok',
    });
    apply.flush({ batchId: 'b2' });
    expect(await applied).toEqual({ batchId: 'b2' });
    http.verify();
  });

  it('S7.3.1: inbox tab', async () => {
    const { http, adapter } = await create();
    expect(adapter.capabilities(target)().artwork).toEqual({ available: true });
    expect(adapter.artworkFromUrl()).toEqual({ available: true });
    const route = (r: { url: string }) =>
      r.url.split('?')[0].endsWith('/v1/inbox/artwork');
    const query = (url: string) =>
      Object.fromEntries(new URL(url, 'http://x').searchParams);

    const file = new File(['x'], 'cover.png', { type: 'image/png' });
    for (const source of [{ file }, { url: 'https://example.com/a.png' }]) {
      const [key, value] = Object.entries(source)[0];
      for (const token of [undefined, 'tok']) {
        const sent = firstValueFrom<unknown>(
          token === undefined
            ? adapter.setArtwork(target, source, true)
            : adapter.setArtwork(target, source, false, token),
        );
        await tick();
        const put = http.expectOne(route);
        expect(put.request.method).toBe('PUT');
        expect(query(put.request.urlWithParams)).toEqual({ path: PATH });
        const body = put.request.body as FormData;
        expect(body.get(key)).toBe(value);
        expect(body.get('dryRun')).toBe(String(token === undefined));
        expect(body.get('planToken')).toBe(token ?? null);
        put.flush(token === undefined ? planOut : { batchId: 'b3' });
        expect(await sent).toEqual(
          token === undefined ? plan : { batchId: 'b3' },
        );
      }
    }

    const preview = firstValueFrom(adapter.setArtwork(target, null, true));
    await tick();
    const dry = http.expectOne(route);
    expect(dry.request.method).toBe('DELETE');
    expect(dry.request.urlWithParams).not.toContain('#');
    expect(query(dry.request.urlWithParams)).toEqual({
      path: PATH,
      dryRun: 'true',
    });
    dry.flush(planOut);
    expect(await preview).toEqual(plan);

    const applied = firstValueFrom(
      adapter.setArtwork(target, null, false, 'tok'),
    );
    await tick();
    const apply = http.expectOne(route);
    expect(apply.request.method).toBe('DELETE');
    expect(query(apply.request.urlWithParams)).toEqual({
      path: PATH,
      dryRun: 'false',
      planToken: 'tok',
    });
    apply.flush({ batchId: 'b4' });
    expect(await applied).toEqual({ batchId: 'b4' });
    http.verify();
  });

  it('S8.2.3: lacking operations', async () => {
    const { http, adapter } = await create();
    const caps = adapter.capabilities(target)();
    expect(caps.replace).toEqual({
      available: false,
      reason: WAITING_FOR_API,
    });
    expect(caps.tags).toEqual({ available: true });
    expect(caps.clean).toEqual({ available: true });
    http.verify();
  });

  it('S10.1.2: inbox', async () => {
    const { http, adapter } = await create();
    const range = { startMs: 10000, endMs: 180000 };
    const preview = firstValueFrom(adapter.trim(target, range, true));
    await tick();
    const dry = http.expectOne('/v1/inbox/trim');
    expect(dry.request.method).toBe('POST');
    expect(dry.request.body).toEqual({
      path: PATH,
      startSeconds: 10,
      endSeconds: 180,
      dryRun: true,
    });
    dry.flush({
      affected: 1,
      truncated: false,
      planToken: 'tok',
      refusals: [],
      items: [
        { id: 0, path: PATH, before: { length: 200 }, after: { length: 170 } },
      ],
    });
    expect(await preview).toEqual({
      token: 'tok',
      refusals: [],
      items: [
        {
          target,
          before: { length: 200 },
          after: { length: 170 },
          relocation: null,
        },
      ],
    });

    const applied = firstValueFrom(adapter.trim(target, range, false, 'tok'));
    await tick();
    const apply = http.expectOne('/v1/inbox/trim');
    expect(apply.request.body).toEqual({
      path: PATH,
      startSeconds: 10,
      endSeconds: 180,
      dryRun: false,
      planToken: 'tok',
    });
    apply.flush({ jobId: 'j1' });
    expect(await applied).toEqual({ jobId: 'j1' });
    http.verify();
  });

  it('S10.1.2: inbox capability', async () => {
    const { adapter } = await create();
    const caps = adapter.capabilities(target);
    const reason = 'iCloud Sync Library is active';
    const off = { available: false, reason };
    status.set({
      worker: { state: 'running', held: 0 },
      capabilities: {
        library_mutation: off,
        trim: { available: true, reason: null },
      },
    });
    expect(caps().trim).toEqual({ available: true });
    status.set({
      worker: { state: 'running', held: 0 },
      capabilities: { trim: off },
    });
    expect(caps().trim).toEqual(off);
  });

  it('S10.2.2: inbox', async () => {
    const { http, adapter } = await create();
    const out = {
      affected: 1,
      truncated: false,
      planToken: 'tok',
      refusals: [],
      candidate: null,
      items: [
        { id: 0, path: PATH, before: { length: 200 }, after: { length: 170 } },
      ],
    };
    const sources = [
      [{ path: '/in/x.flac' }, { sourcePath: '/in/x.flac' }],
      [{ url: 'https://host/x' }, { sourceUrl: 'https://host/x' }],
    ] as const;
    for (const [source, sent] of sources) {
      const preview = firstValueFrom(adapter.replace(target, source, true));
      await tick();
      const dry = http.expectOne('/v1/inbox/replace');
      expect(dry.request.method).toBe('POST');
      expect(dry.request.body).toEqual({
        path: PATH,
        ...sent,
        force: false,
        dryRun: true,
      });
      dry.flush(out);
      expect((await preview).items[0].target).toEqual(target);

      const applied = firstValueFrom(
        adapter.replace(target, { ...source, force: true }, false, 'tok'),
      );
      await tick();
      const apply = http.expectOne('/v1/inbox/replace');
      expect(apply.request.body).toEqual({
        path: PATH,
        ...sent,
        force: true,
        dryRun: false,
        planToken: 'tok',
      });
      apply.flush({ jobId: 'j1' });
      expect(await applied).toEqual({ jobId: 'j1' });
    }

    const quality = firstValueFrom(
      adapter.probe(target, { path: '/in/x.flac' }),
    );
    await tick();
    const probe = http.expectOne('/v1/inbox/replace');
    expect(probe.request.body).toEqual({
      path: PATH,
      sourcePath: '/in/x.flac',
      force: true,
      dryRun: true,
    });
    probe.flush(out);
    expect(await quality).toEqual({
      format: '',
      bitrateKbps: null,
      sampleRateHz: null,
    });

    const caps = adapter.capabilities(target);
    const reason = 'No ffprobe';
    const replace = (available: boolean, why: string | null): StatusFrame => ({
      worker: { state: 'running', held: 0 },
      capabilities: {
        library_mutation: { available: false, reason: 'iCloud' },
        replace: { available, reason: why },
      },
    });
    status.set(replace(false, reason));
    expect(caps().replace).toEqual({ available: false, reason });
    status.set(replace(true, null));
    expect(caps().replace).toEqual({ available: true });
    http.verify();
  });
});
