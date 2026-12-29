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
import { provideRnfToasts } from '@rn-forge/ng-tailwind';
import { GridHarness } from '@rn-forge/ng-tailwind/testing';
import type { AlbumOut, TrackOut } from '../../api/client';
import { provideApiClient } from '../../core/api-client';
import type { JobFrame, StatusFrame } from '../../core/live/frames';
import { LiveState } from '../../core/live/live-state';
import { MediaEditor } from '../../domain/media-editor/media-editor';
import { trackEditorProviders } from '../../domain/media-editor/track-editor-providers';
import { Player } from '../../domain/player/player';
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
    TestBed.configureTestingModule({
      providers: [
        provideRouter([
          {
            path: 'albums/:id',
            component: AlbumPage,
            providers: trackEditorProviders(),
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
      'Length',
    ]);
    expect(titles()).toEqual([
      'Freddie Freeloader Miles Davis',
      'So What Miles Davis',
    ]);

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
    expect(titles()).toEqual(['Freddie Freeloader Miles Davis']);
  });

  it('S4.2.10: play selection', async () => {
    const play = vi
      .spyOn(TestBed.inject(Player), 'play')
      .mockImplementation(() => undefined);
    await mount();
    await answerAlbum();
    await answerTracks([t1, t2]);
    const grid = await TestbedHarnessEnvironment.harnessForFixture(
      harness.fixture,
      GridHarness,
    );
    const rows = await grid.getRows();
    await rows[1].toggleCheckbox();
    await rows[0].toggleCheckbox();
    await settle();
    const actions = () =>
      Array.from<HTMLButtonElement>(
        (harness.fixture.nativeElement as HTMLElement).querySelectorAll(
          'rnf-toolbar button[rnfButton]',
        ),
      );
    expect(actions().map((b) => b.textContent?.trim())).toEqual([
      'Edit 2',
      'Play 2',
      'Add to playlist',
    ]);
    actions()[1].click();
    await settle();
    expect(play).toHaveBeenCalledTimes(1);
    expect(play.mock.calls[0][0].map((item) => item.key)).toEqual([
      'track:1',
      'track:2',
    ]);
  });

  it('S4.2.5: every track list', async () => {
    const width = window.innerWidth;
    const setWidth = (value: number) => {
      Object.defineProperty(window, 'innerWidth', {
        configurable: true,
        value,
      });
      window.dispatchEvent(new Event('resize'));
    };
    setWidth(1280);
    try {
      await mount();
      await answerAlbum();
      await answerTracks([t1, t2]);
      const root = el();
      root
        .querySelector<HTMLElement>(
          '[role=row][data-row-index="1"] [data-testid=title-cell]',
        )!
        .click();
      await settle();
      await new Promise((r) => setTimeout(r, 200));
      await settle();
      http.expectOne((r) => r.url.endsWith('/v1/tracks/2')).flush(t2);
      for (const req of http.match((r) => r.url.includes('/v1/fields'))) {
        req.flush({ items: [] });
      }
      await settle();
      expect(
        root.querySelector('app-details-panel h2')?.textContent?.trim(),
      ).toBe(t2.title);
      expect(root.querySelector('rnf-toolbar')).toBeNull();
    } finally {
      setWidth(width);
    }
  });

  it('S5.3.5: tracks', async () => {
    const width = window.innerWidth;
    const setWidth = (value: number) => {
      Object.defineProperty(window, 'innerWidth', {
        configurable: true,
        value,
      });
      window.dispatchEvent(new Event('resize'));
    };
    setWidth(1280);
    try {
      await mount();
      await answerAlbum();
      await answerTracks([t1, t2]);
      const open = vi.spyOn(editor(), 'open').mockResolvedValue(undefined);
      const grid = await TestbedHarnessEnvironment.harnessForFixture(
        harness.fixture,
        GridHarness,
      );
      await (await grid.getRows())[1].doubleClickCell(2);
      await settle();
      await new Promise((r) => setTimeout(r, 200));
      await settle();
      http.expectOne((r) => r.url.endsWith('/v1/tracks/2')).flush(t2);
      for (const req of http.match((r) => r.url.includes('/v1/fields'))) {
        req.flush({ items: [] });
      }
      await settle();
      expect(
        el().querySelector('app-details-panel h2')?.textContent?.trim(),
      ).toBe(t2.title);
      expect(open).toHaveBeenCalledExactlyOnceWith({ kind: 'track', id: 2 }, [
        { kind: 'track', id: 1 },
        { kind: 'track', id: 2 },
      ]);
    } finally {
      setWidth(width);
    }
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
  const loadPage = async () => {
    await mount();
    await answerAlbum();
    await answerTracks([t1]);
  };
  const editor = () => {
    const found = harness.routeDebugElement?.injector.get(MediaEditor);
    expect(found, 'MediaEditor').toBeTruthy();
    return found as MediaEditor;
  };
  const save = async (albumId = 'abc') => {
    editor().albumSaved.next({ albumId, jobId: 'j1', trackId: 1 });
    await next();
  };
  const edit = async () => {
    await loadPage();
    await save();
  };
  const emit = async (...frames: JobFrame[]) => {
    live.lastFrames.set(new Map(frames.map((f) => [f.id, f])));
    await next();
  };

  it('S6.6.1: edit album', async () => {
    await loadPage();
    const open = vi.spyOn(editor(), 'open').mockResolvedValue(undefined);
    editButton().click();
    await next();
    expect(open).toHaveBeenCalledExactlyOnceWith({ kind: 'album', id: 'abc' });
    http.expectNone(anyTracks);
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

  it("S4.1.9: another album's save", async () => {
    await loadPage();
    await save('def');
    await emit(jobFrame('j1', 'succeeded'));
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
    const open = vi.spyOn(editor(), 'open');
    expect(editButton().getAttribute('aria-disabled')).toBe('true');
    editButton().focus();
    expect(description(editButton())).toContain('Sync is active');
    editButton().click();
    await next();
    http.expectNone(anyTracks);
    expect(open).not.toHaveBeenCalled();
  });

  it('S2.9.1: album meta moves', async () => {
    await mount();
    await answerAlbum();
    await answerTracks([t1]);
    expect(el().querySelectorAll('[data-testid=album-meta]')).toHaveLength(1);
    expect(
      el().querySelector('app-page-hero [data-testid=album-meta]'),
    ).not.toBeNull();
  });

  it('S2.9.1: search within', async () => {
    await mount();
    await answerAlbum();
    await answerTracks([t1]);
    expect(
      el().querySelector('input[type=search]')?.getAttribute('placeholder'),
    ).toBe('Search within this view…');
  });
});
