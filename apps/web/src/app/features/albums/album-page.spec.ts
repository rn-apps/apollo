import { TestbedHarnessEnvironment } from '@angular/cdk/testing/testbed';
import { provideHttpClient } from '@angular/common/http';
import {
  HttpTestingController,
  provideHttpClientTesting,
  TestRequest,
} from '@angular/common/http/testing';
import { ApplicationInitStatus, Component, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import {
  provideCommandRegistry,
  provideRnForgeCoreConfig,
} from '@rn-forge/ng/core';
import { provideRnfToasts, RnfToasts } from '@rn-forge/ng-tailwind';
import { GridHarness } from '@rn-forge/ng-tailwind/testing';
import type { AlbumOut, TrackOut } from '../../api/client';
import { provideApiClient } from '../../core/api-client';
import type { JobFrame, StatusFrame } from '../../core/live/frames';
import { LiveState } from '../../core/live/live-state';
import { BulkEdit } from '../../domain/bulk-edit/bulk-edit';
import { trackEditorProviders } from '../../domain/media-editor/track-editor-providers';
import { AlbumPage } from './album-page';

const isAlbum = (id: string) => (r: { method: string; url: string }) =>
  r.method === 'GET' && new RegExp(`/v1/albums/${id}(\\?|$)`).test(r.url);
const isTracks = (id: string) => (r: { method: string; url: string }) =>
  r.method === 'GET' &&
  new RegExp(`/v1/albums/${id}/tracks(\\?|$)`).test(r.url);
const anyTracks = (r: { url: string }) => r.url.includes('/tracks');

const album = (extra: Partial<AlbumOut> = {}): AlbumOut => ({
  id: 'abc',
  album: 'Kind of Blue',
  albumartist: 'Miles Davis',
  genre: 'Jazz',
  year: 1959,
  trackCount: 5,
  discCount: 1,
  totalLength: 2744,
  formats: ['FLAC'],
  comp: false,
  needsReviewCount: 0,
  missingCount: 0,
  ...extra,
});

const track = (id: number, title: string): TrackOut => ({
  id,
  path: `/m/${id}.flac`,
  title,
  artist: 'Miles Davis',
  track: id,
  disc: 1,
  length: 200,
});

const t1 = track(1, 'So What');
const t2 = track(2, 'Freddie Freeloader');

const ready: StatusFrame = {
  worker: { state: 'running', held: 0 },
  capabilities: { library_mutation: { available: true, reason: null } },
};

const live = {
  status: signal<StatusFrame | null>(ready),
  lastFrames: signal(new Map<string, JobFrame>()),
};

const bulk = { open: vi.fn() };

const jobFrame = (id: string, state: JobFrame['state']): JobFrame => ({
  id,
  type: 'bulk_edit',
  state,
  progress: 1,
  progressNote: null,
  error: null,
  createdAt: '2026-01-01T00:00:00Z',
  startedAt: null,
  finishedAt: null,
});

@Component({ template: '' })
class Albums {}

const param = (req: TestRequest, name: string) =>
  new URL(req.request.urlWithParams, 'http://apollo.local').searchParams.get(
    name,
  );

describe('album page', () => {
  let http: HttpTestingController;
  let harness: RouterTestingHarness;

  beforeAll(() => {
    HTMLElement.prototype.scrollTo ??= () => undefined;
  });

  beforeEach(async () => {
    localStorage.clear();
    live.status.set(ready);
    live.lastFrames.set(new Map());
    bulk.open.mockReset().mockResolvedValue({ jobId: 'j1' });
    TestBed.configureTestingModule({
      providers: [
        provideRouter([
          {
            path: 'albums/:id',
            component: AlbumPage,
            providers: [
              ...trackEditorProviders(),
              { provide: BulkEdit, useValue: bulk },
            ],
          },
          { path: 'albums', component: Albums },
        ]),
        provideHttpClient(),
        provideHttpClientTesting(),
        ...provideApiClient(),
        provideCommandRegistry({}),
        provideRnfToasts({ closeLabel: 'Dismiss' }),
        provideRnForgeCoreConfig({ appName: 'apollo' }),
        { provide: LiveState, useValue: live },
      ],
    });
    await TestBed.inject(ApplicationInitStatus).donePromise;
    http = TestBed.inject(HttpTestingController);
  });

  afterEach(() => http.verify());

  const settle = async () => {
    for (let i = 0; i < 4; i++) {
      harness.fixture.detectChanges();
      await harness.fixture.whenStable();
    }
  };
  const next = async () => {
    await settle();
    await new Promise((r) => setTimeout(r));
    await settle();
  };
  const el = () => harness.fixture.nativeElement as HTMLElement;
  const h1 = () => el().querySelector('h1')?.textContent?.trim();
  const meta = () =>
    el().querySelector('[data-testid=album-meta]')?.textContent?.trim();
  const rows = () => [
    ...el().querySelectorAll<HTMLElement>('[role=row][data-row-index]'),
  ];
  const titles = () =>
    rows().map((r) =>
      r.querySelectorAll('[role=gridcell]')[3]?.textContent?.trim(),
    );

  const mount = async (url = '/albums/abc') => {
    harness = await RouterTestingHarness.create();
    el().style.cssText = 'height: 400px; display: block';
    await harness.navigateByUrl(url, AlbumPage);
    await next();
  };
  const answerAlbum = async (body: AlbumOut = album()) => {
    http.expectOne(isAlbum(body.id)).flush(body);
    await next();
  };
  const answerTracks = async (items: TrackOut[], id = 'abc') => {
    const req = http.expectOne(isTracks(id));
    req.flush({ items, nextPageToken: null, totalSize: items.length });
    await next();
    return req;
  };
  const fail = async (status: number, type: string, detail: string) => {
    http.expectOne(isAlbum('abc')).flush(
      { type, title: 'Error', status, detail },
      {
        status,
        statusText: 'Error',
        headers: { 'Content-Type': 'application/problem+json' },
      },
    );
    await next();
  };

  it('S5.3.3: header', async () => {
    await mount();
    http.expectNone(anyTracks);
    expect(h1()).toBe('Album');
    expect(el().querySelector('app-workspace')).toBeNull();
    await answerAlbum();
    await answerTracks([t1]);
    expect(h1()).toBe('Kind of Blue');
    expect(meta()).toBe('Miles Davis · 1959 · 5 tracks · 45:44');
  });

  it('S5.3.3: tracks', async () => {
    await mount();
    await answerAlbum();
    const first = await answerTracks([t2, t1]);
    expect(param(first, 'pageSize')).toBe('100');
    expect(param(first, 'sort')).toBeNull();
    const grid = await TestbedHarnessEnvironment.harnessForFixture(
      harness.fixture,
      GridHarness,
    );
    const headers = await grid.getHeaders();
    expect(headers.map((h) => h.trim())).toEqual([
      '#',
      'Disc',
      'Title',
      'Artist',
      'Length',
    ]);
    expect(titles()).toEqual(['Freddie Freeloader', 'So What']);

    const input = el().querySelector('input[type=search]') as HTMLInputElement;
    input.value = 'title:So';
    input.dispatchEvent(new Event('input'));
    el()
      .querySelector('form[role=search]')
      ?.dispatchEvent(new Event('submit', { cancelable: true }));
    await next();
    const router = TestBed.inject(Router);
    expect(router.parseUrl(router.url).queryParams).toEqual({ q: 'title:So' });
    const filtered = await answerTracks([t1]);
    expect(param(filtered, 'q')).toBe('title:So');
  });

  it('S5.3.3: opens editor', async () => {
    await mount();
    await answerAlbum();
    await answerTracks([t1, t2]);
    rows()[1].click();
    await settle();
    rows()[1].dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }),
    );
    await next();
    expect(TestBed.inject(Router).url).toContain('item=track:2');
    http.expectOne((r) => r.url.endsWith('/v1/tracks/2')).flush(t2);
    http.expectOne((r) => r.url.includes('/v1/fields')).flush({ items: [] });
    await next();
  });

  it('S5.3.3: not found', async () => {
    await mount();
    await fail(404, '/problems/not-found', 'No such album');
    expect(el().textContent).toContain('This album no longer exists');
    const link = [...el().querySelectorAll('a')].find(
      (a) => a.textContent?.trim() === 'All albums',
    );
    expect(link?.getAttribute('href')).toBe('/albums');
    expect(h1()).toBe('Album');
    http.expectNone(anyTracks);
  });

  it('S5.3.3: header variants', async () => {
    await mount();
    await answerAlbum(
      album({
        albumartist: null,
        year: null,
        trackCount: 1,
        discCount: 2,
        totalLength: 200,
      }),
    );
    await answerTracks([t1]);
    expect(meta()).toBe('1 track · 2 discs · 3:20');
  });

  it('S5.3.3: load error', async () => {
    await mount();
    await fail(500, '/problems/internal', 'The index is broken');
    expect(el().textContent).toContain('Could not load');
    expect(el().textContent).toContain('The index is broken');
    expect(h1()).toBe('Album');
    http.expectNone(anyTracks);
  });

  it('S5.3.3: another album', async () => {
    await mount();
    await answerAlbum();
    await answerTracks([t1]);
    await harness.navigateByUrl('/albums/def');
    await next();
    expect(el().querySelector('app-workspace')).toBeNull();
    http.expectNone(anyTracks);
    await answerAlbum(album({ id: 'def', album: 'Blue Train' }));
    await answerTracks([t2], 'def');
    expect(h1()).toBe('Blue Train');
    expect(titles()).toEqual(['Freddie Freeloader']);
  });

  const editButton = () => {
    const found = [...el().querySelectorAll('button')].find(
      (b) => b.textContent?.trim() === 'Edit album',
    );
    expect(found, 'button Edit album').toBeTruthy();
    return found as HTMLButtonElement;
  };
  const description = (b: HTMLElement) =>
    (b.getAttribute('aria-describedby') ?? '')
      .split(' ')
      .map((id) => document.getElementById(id)?.textContent);
  const isIds = (r: { urlWithParams: string }) => {
    const url = new URL(r.urlWithParams, 'http://apollo.local');
    return (
      url.pathname.endsWith('/v1/albums/abc/tracks') &&
      url.searchParams.get('pageSize') === '500'
    );
  };
  const answerIds = async (ids: number[], nextPageToken: string | null) => {
    const req = http.expectOne(isIds);
    req.flush({
      items: ids.map((id) => track(id, `T${id}`)),
      nextPageToken,
      totalSize: 12,
    });
    await next();
    return req;
  };
  const loadPage = async () => {
    await mount();
    await answerAlbum();
    await answerTracks([t1]);
  };
  const edit = async () => {
    await loadPage();
    editButton().click();
    await next();
    await answerIds([1, 2], null);
  };
  const emit = async (...frames: JobFrame[]) => {
    live.lastFrames.set(new Map(frames.map((f) => [f.id, f])));
    await next();
  };

  it('S6.6.1: edit album', async () => {
    await loadPage();
    editButton().click();
    await next();
    expect(editButton().getAttribute('aria-disabled')).toBe('true');
    expect(description(editButton())).toContain("Loading the album's tracks");
    const ids = Array.from({ length: 12 }, (_, i) => i + 1);
    const first = await answerIds(ids.slice(0, 8), 'p2');
    expect(param(first, 'pageToken')).toBeNull();
    const second = await answerIds(ids.slice(8), null);
    expect(param(second, 'pageToken')).toBe('p2');
    expect(bulk.open).toHaveBeenCalledExactlyOnceWith(
      ids.map((id) => ({ kind: 'track', id })),
      {
        fields: [
          'album',
          'albumartist',
          'year',
          'disctotal',
          'genres',
          'comp',
          'labels',
        ],
      },
    );
    expect(editButton().getAttribute('aria-disabled')).not.toBe('true');
  });

  it('S6.6.1: renamed', async () => {
    await edit();
    await emit(jobFrame('j1', 'succeeded'));
    await fail(404, '/problems/not-found', 'No such album');
    http
      .expectOne((r) => r.url.endsWith('/v1/tracks/1'))
      .flush({ ...t1, album: 'New' });
    await next();
    expect(TestBed.inject(Router).url).toBe('/albums?q=New');
  });

  it('S6.6.1: refreshed', async () => {
    await edit();
    await emit(jobFrame('j1', 'succeeded'));
    await answerAlbum(album({ year: 1960 }));
    await answerTracks([t1]);
    expect(meta()).toContain('1960');
    await emit(jobFrame('j1', 'succeeded'), jobFrame('j2', 'succeeded'));
    http.expectNone(isAlbum('abc'));
    http.expectNone(anyTracks);
  });

  it('S6.6.1: job failed', async () => {
    await edit();
    await emit(jobFrame('j1', 'failed'));
    http.expectNone(isAlbum('abc'));
    http.expectNone(anyTracks);
  });

  it('S6.6.1: capability', async () => {
    live.status.set({
      ...ready,
      capabilities: {
        library_mutation: { available: false, reason: 'Sync is active' },
      },
    });
    await loadPage();
    expect(editButton().getAttribute('aria-disabled')).toBe('true');
    editButton().focus();
    expect(description(editButton())).toContain('Sync is active');
    editButton().click();
    await next();
    http.expectNone(anyTracks);
    expect(bulk.open).not.toHaveBeenCalled();
  });

  it('S6.6.1: page failure', async () => {
    await loadPage();
    editButton().click();
    await next();
    await answerIds([1], 'p2');
    http
      .expectOne((r) => r.url.includes('/v1/albums/abc/tracks'))
      .flush(
        {
          type: '/problems/internal',
          title: 'Error',
          status: 500,
          detail: 'The index is broken',
        },
        {
          status: 500,
          statusText: 'Error',
          headers: { 'Content-Type': 'application/problem+json' },
        },
      );
    await next();
    expect(bulk.open).not.toHaveBeenCalled();
    const toasts = TestBed.inject(RnfToasts).toasts();
    expect(toasts.map((t) => t.options)).toEqual([
      { message: 'The index is broken', tone: 'danger' },
    ]);
  });
});
