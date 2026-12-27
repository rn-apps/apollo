import { provideHttpClient } from '@angular/common/http';
import {
  HttpTestingController,
  provideHttpClientTesting,
  TestRequest,
} from '@angular/common/http/testing';
import { ApplicationInitStatus, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { firstValueFrom } from 'rxjs';
import { provideApiClient } from '../../core/api-client';
import type { StatusFrame } from '../../core/live/frames';
import { LiveState } from '../../core/live/live-state';
import { TrackBulkAdapter } from '../bulk-edit/track-bulk-adapter';
import { ApiAlbumAdapter } from './album-adapter';

const status = signal<StatusFrame | null>(null);
const tick = () => new Promise((r) => setTimeout(r));
const param = (req: TestRequest, name: string) =>
  new URL(req.request.urlWithParams, 'http://apollo.local').searchParams.get(
    name,
  );
const isAlbum = (r: { url: string }) => /\/v1\/albums\/abc(\?|$)/.test(r.url);
const isTracks = (r: { url: string }) =>
  /\/v1\/albums\/abc\/tracks(\?|$)/.test(r.url);

describe('album adapter', () => {
  const create = async () => {
    status.set(null);
    TestBed.configureTestingModule({
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        ...provideApiClient(),
        { provide: LiveState, useValue: { status } },
        TrackBulkAdapter,
        ApiAlbumAdapter,
      ],
    });
    await TestBed.inject(ApplicationInitStatus).donePromise;
    return {
      http: TestBed.inject(HttpTestingController),
      adapter: TestBed.inject(ApiAlbumAdapter),
    };
  };

  it('S4.1.9: loads an album', async () => {
    const { http, adapter } = await create();
    const loaded = firstValueFrom(adapter.load('abc'));
    await tick();
    http.expectOne(isAlbum).flush({
      id: 'abc',
      album: 'Kind of Blue',
      albumartist: 'Miles Davis',
    });
    const page = (ids: number[], nextPageToken: string | null) => ({
      items: ids.map((id) => ({ id, hasArtwork: true })),
      nextPageToken,
      totalSize: 3,
    });
    const first = http.expectOne(isTracks);
    expect(param(first, 'pageSize')).toBe('500');
    expect(param(first, 'pageToken')).toBeNull();
    first.flush(page([7, 3], 'p2'));
    await tick();
    const second = http.expectOne(isTracks);
    expect(param(second, 'pageSize')).toBe('500');
    expect(param(second, 'pageToken')).toBe('p2');
    second.flush(page([5], null));
    expect(await loaded).toEqual({
      target: { kind: 'album', id: 'abc' },
      title: 'Kind of Blue',
      artist: 'Miles Davis',
      artworkUrl: '/v1/tracks/7/artwork',
      tracks: [7, 3, 5].map((id) => ({ kind: 'track', id })),
    });
    http.verify();
  });

  it('S4.1.9: album capabilities', async () => {
    const { adapter } = await create();
    expect(adapter.capabilities().artwork).toEqual({
      available: false,
      reason: 'Album artwork cannot be changed yet',
    });
    expect(adapter.capabilities().clean).toEqual({
      available: false,
      reason: 'Tags are cleaned one track at a time',
    });
    expect(adapter.capabilities().tags.available).toBe(false);
    status.set({
      worker: { state: 'running', held: 0 },
      capabilities: { library_mutation: { available: true, reason: null } },
    });
    expect(adapter.capabilities().tags).toEqual({ available: true });
    expect(adapter.capabilities().clean.available).toBe(false);
  });
});
