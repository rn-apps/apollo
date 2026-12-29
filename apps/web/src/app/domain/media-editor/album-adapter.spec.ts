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
      annotationKey: null,
      albumartist: 'Miles Davis',
      album: 'Kind of Blue',
    });
    http.verify();
  });

  it('S4.1.9: album capabilities', async () => {
    const { adapter } = await create();
    expect(adapter.capabilities().artwork.available).toBe(false);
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
    expect(adapter.capabilities().artwork).toEqual({ available: true });
    expect(adapter.capabilities().clean.available).toBe(false);
  });

  it('S7.2.1: album tab', async () => {
    const { http, adapter } = await create();
    status.set({
      worker: { state: 'running', held: 0 },
      capabilities: { library_mutation: { available: true, reason: null } },
    });
    expect(adapter.capabilities().artwork).toEqual({ available: true });
    const target = { kind: 'album' as const, id: 'abc' };
    const file = new File(['x'], 'cover.jpg', { type: 'image/jpeg' });
    const isArtwork = (r: { url: string }) =>
      /\/v1\/albums\/abc\/artwork(\?|$)/.test(r.url);

    const planned = firstValueFrom(adapter.setArtwork(target, { file }, true));
    await tick();
    const dry = http.expectOne(isArtwork);
    expect(dry.request.method).toBe('PUT');
    const form = dry.request.body as FormData;
    expect(form).toBeInstanceOf(FormData);
    expect(form.get('file')).toBeInstanceOf(Blob);
    expect(form.get('dryRun')).toBe('true');
    expect(form.has('planToken')).toBe(false);
    dry.flush({
      items: [{ id: 7, path: '/m/a.mp3', before: {}, after: {} }],
      refusals: [],
      affected: 1,
      truncated: false,
      planToken: 't1',
    });
    expect(await planned).toMatchObject({
      token: 't1',
      items: [{ target: { kind: 'track', id: 7 } }],
    });

    const applied = firstValueFrom(
      adapter.setArtwork(target, { file }, false, 't1'),
    );
    await tick();
    const apply = http.expectOne(isArtwork);
    const sent = apply.request.body as FormData;
    expect(sent.get('dryRun')).toBe('false');
    expect(sent.get('planToken')).toBe('t1');
    apply.flush({ jobId: 'j1' });
    expect(await applied).toEqual({ jobId: 'j1' });

    await expect(
      firstValueFrom(adapter.setArtwork(target, null, true)),
    ).rejects.toThrow('An album has no Remove');
    http.verify();
  });
});
