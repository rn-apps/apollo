import { provideHttpClient } from '@angular/common/http';
import {
  HttpTestingController,
  provideHttpClientTesting,
} from '@angular/common/http/testing';
import { ApplicationInitStatus } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { firstValueFrom, Observable } from 'rxjs';
import type { CheckOut } from '../../api/client';
import { provideApiClient } from '../../core/api-client';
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

const create = async () => {
  TestBed.configureTestingModule({
    providers: [
      provideHttpClient(),
      provideHttpClientTesting(),
      ...provideApiClient(),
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
    expect(ready.check).toEqual({ status: 'ok', issues: [] });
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
      issues: [
        {
          code: 'missing-tag',
          field: 'language',
          message: 'Language is missing',
        },
        {
          code: 'missing-tag',
          field: 'albumartist',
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
      issues: [{ code: 'unreadable', message: 'not audio' }],
    });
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
    for (const [op, cap] of Object.entries(caps)) {
      expect(cap, op).toEqual({
        available: false,
        reason:
          op === 'replace'
            ? 'Replace works on library tracks only'
            : 'Not available yet',
      });
    }
    const source = { path: '/x' };
    const range = { startMs: 0, endMs: 1 };
    const calls: Observable<unknown>[] = [
      adapter.probe(target, source),
      adapter.saveTags(target, {}, true),
      adapter.saveTags(target, {}, false, 't'),
      adapter.cleanTags(target, true),
      adapter.tagsFromPath(target, true),
      adapter.trim(target, range, true),
      adapter.replace(target, source, true),
    ];
    for (const call of calls) {
      await expect(firstValueFrom(call)).rejects.toThrow('Not available yet');
    }
    http.verify();
  });
});
