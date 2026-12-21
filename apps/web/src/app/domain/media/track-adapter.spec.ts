import { provideHttpClient } from '@angular/common/http';
import {
  HttpTestingController,
  provideHttpClientTesting,
} from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { ApplicationInitStatus } from '@angular/core';
import { provideApiClient } from '../../core/api-client';
import { MediaItem } from './media';
import { EDITING_UNAVAILABLE, TrackMediaAdapter } from './track-adapter';

const descriptor = (name: string, kind: string, order: number) => ({
  name,
  label: name,
  kind,
  group: 'identity',
  order,
});

describe('track adapter', () => {
  it('S5.1.3: adapter load only', async () => {
    TestBed.configureTestingModule({
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        ...provideApiClient(),
        TrackMediaAdapter,
      ],
    });
    await TestBed.inject(ApplicationInitStatus).donePromise;
    const http = TestBed.inject(HttpTestingController);
    const adapter = TestBed.inject(TrackMediaAdapter);
    const target = { kind: 'track', id: 7 } as const;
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
    expect(loaded?.audioUrl).toBe('/v1/tracks/7/audio');
    expect(loaded?.artworkUrl).toBeNull();
    expect(loaded?.quality.bitrateKbps).toBe(320);
    const caps = adapter.capabilities(target)();
    expect(Object.keys(caps)).toHaveLength(6);
    for (const cap of Object.values(caps)) {
      expect(cap).toEqual({ available: false, reason: EDITING_UNAVAILABLE });
    }
    let error: Error | undefined;
    adapter.saveTags(target, {}, true).subscribe({ error: (e) => (error = e) });
    expect(error?.message).toBe('Editing arrives with tag editing');
    http.verify();
  });
});
