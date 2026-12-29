import { Dialog } from '@angular/cdk/dialog';
import { TestbedHarnessEnvironment } from '@angular/cdk/testing/testbed';
import { provideHttpClient } from '@angular/common/http';
import {
  HttpTestingController,
  provideHttpClientTesting,
} from '@angular/common/http/testing';
import { ApplicationInitStatus, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import {
  injectInvalidation,
  provideCommandRegistry,
  provideRnForgeCoreConfig,
} from '@rn-forge/ng/core';
import { provideRnfToasts } from '@rn-forge/ng-tailwind';
import { GridHarness } from '@rn-forge/ng-tailwind/testing';
import type { PlaylistDetailOut, PlaylistTrackOut } from '../../api/client';
import { provideApiClient } from '../../core/api-client';
import type { StatusFrame } from '../../core/live/frames';
import { LiveState } from '../../core/live/live-state';
import { trackEditorProviders } from '../../domain/media-editor/track-editor-providers';
import { PlaylistPage } from './playlist-page';

const playlist: PlaylistDetailOut = {
  id: 'p1',
  name: 'Late night',
  kind: 'static',
  trackCount: 2,
  ids: [2, 1],
  query: null,
  description: null,
  exportPath: null,
  fromApple: false,
  appleImportedAt: null,
  createdAt: '2026-01-01T00:00:00Z',
  updatedAt: '2026-01-01T00:00:00Z',
};

const track = (
  id: number,
  position: number,
  title: string,
): PlaylistTrackOut => ({
  id,
  position,
  title,
  path: `/m/${id}.flac`,
  artist: 'Miles Davis',
  length: 200,
});

const t1 = track(2, 1, 'Freddie Freeloader');
const t2 = track(1, 2, 'So What');

const live = {
  status: signal<StatusFrame | null>({
    worker: { state: 'running', held: 0 },
    capabilities: { library_mutation: { available: true, reason: null } },
  }),
  lastFrames: signal(new Map()),
};

const isOne = (r: { method: string; url: string }) =>
  r.method === 'GET' && /\/v1\/playlists\/p1$/.test(r.url);
const isTracks = (r: { method: string; url: string }) =>
  r.method === 'GET' && /\/v1\/playlists\/p1\/tracks(\?|$)/.test(r.url);

describe('playlist reorder', () => {
  let http: HttpTestingController;
  let harness: RouterTestingHarness;

  beforeAll(() => {
    HTMLElement.prototype.scrollTo ??= () => undefined;
  });

  beforeEach(async () => {
    localStorage.clear();
    TestBed.configureTestingModule({
      providers: [
        provideRouter([
          {
            path: 'playlists/:id',
            component: PlaylistPage,
            providers: trackEditorProviders(),
          },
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
    harness = await RouterTestingHarness.create();
    el().style.cssText = 'height: 400px; display: block';
  });

  afterEach(() => {
    TestBed.inject(Dialog).closeAll();
    http.verify();
  });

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
  const rows = () => [
    ...el().querySelectorAll<HTMLElement>('[role=row][data-row-index]'),
  ];
  const button = (scope: string, label: string) =>
    [...document.body.querySelector(scope)!.querySelectorAll('button')].find(
      (b) => b.textContent?.trim() === label,
    )!;
  const grid = () =>
    TestbedHarnessEnvironment.harnessForFixture(harness.fixture, GridHarness);

  const answerOne = async (body: PlaylistDetailOut = playlist) => {
    http.expectOne(isOne).flush(body);
    await next();
  };
  const answerTracks = async (items: PlaylistTrackOut[]) => {
    http
      .expectOne(isTracks)
      .flush({ items, nextPageToken: null, totalSize: items.length });
    await next();
  };
  const visit = async (items: PlaylistTrackOut[] = [t1, t2]) => {
    await harness.navigateByUrl('/playlists/p1');
    await next();
    await answerOne({ ...playlist, trackCount: items.length });
    await answerTracks(items);
  };

  const titles = () =>
    rows().map((r) =>
      r.querySelector('[data-testid=title-cell] span')?.textContent?.trim(),
    );
  const handles = () => el().querySelectorAll('.rnf-grid-drag-cell');
  const has = (label: string) =>
    !!button('app-playlist-page', label) as boolean;
  const move = async (row: number, direction: 'up' | 'down') => {
    // The grid moves its focused row; the click also fills the details panel.
    await (await (await grid()).getRows())[row].click();
    await next();
    http.match((r) => /\/v1\/(tracks\/\d+|fields)$/.test(r.url));
    await (await (await grid()).getRows())[row].move(direction);
    await next();
  };
  const select = async (...indexes: number[]) => {
    const gridRows = await (await grid()).getRows();
    for (const i of indexes) await gridRows[i].toggleCheckbox();
    await settle();
  };
  const isPatch = { method: 'PATCH', url: '/v1/playlists/p1' };
  const plan = {
    affected: 1,
    truncated: false,
    planToken: 'tok',
    refusals: [],
    items: [
      {
        id: 0,
        path: 'Playlist: Late night',
        before: { order: '2, 1' },
        after: { order: '1, 2' },
      },
    ],
  };
  /** Answers one dry run and returns the body it was asked with. */
  const previewed = () => {
    const request = http.expectOne(isPatch);
    request.flush(plan);
    return request.request.body;
  };

  it('S13.3.1: move', async () => {
    await visit();
    expect(handles().length).toBeGreaterThan(0);
    expect(has('Save order')).toBe(false);

    await move(0, 'down');
    expect(titles()).toEqual(['So What', 'Freddie Freeloader']);
    expect(has('Save order')).toBe(true);
    expect(has('Discard order')).toBe(true);
    // Both would use the saved order, not the one shown.
    const blocked = () =>
      ['Export M3U8', 'Send to Music.app'].map(
        (label) => button('app-playlist-page', label).disabled,
      );
    expect(blocked()).toEqual([true, true]);

    // Back to the saved order: nothing is left to save.
    await move(1, 'up');
    expect(titles()).toEqual(['Freddie Freeloader', 'So What']);
    expect(has('Save order')).toBe(false);
    expect(has('Discard order')).toBe(false);
    expect(blocked()).toEqual([false, false]);
  });

  it('S13.3.1: save', async () => {
    const ids = Array.from({ length: 150 }, (_, i) => i + 1);
    await harness.navigateByUrl('/playlists/p1');
    await next();
    await answerOne({ ...playlist, trackCount: 150, ids });
    http.expectOne(isTracks).flush({
      items: ids.slice(0, 100).map((id) => track(id, id, `Track ${id}`)),
      nextPageToken: 'page2',
      totalSize: 150,
    });
    await next();

    await move(0, 'down');
    button('app-playlist-page', 'Save order').click();
    await next();
    const moved = [2, 1, ...ids.slice(2)];
    expect(previewed()).toEqual({ ids: moved, dryRun: true });
    await next();
    button('app-dry-run-dialog', 'Apply').click();
    await next();
    const apply = http.expectOne(isPatch);
    expect(apply.request.body).toEqual({
      ids: moved,
      dryRun: false,
      planToken: 'tok',
    });
    apply.flush({ batchId: 'b1', playlistId: 'p1' });
    await next();
    expect(has('Save order')).toBe(false);
    await answerOne({ ...playlist, trackCount: 150, ids: moved });
    http
      .expectOne(isTracks)
      .flush({ items: [], nextPageToken: null, totalSize: 0 });
    await next();
  });

  it('S13.3.1: discard', async () => {
    await visit();
    await move(0, 'down');
    button('app-playlist-page', 'Discard order').click();
    await next();
    await answerTracks([t1, t2]);
    expect(titles()).toEqual(['Freddie Freeloader', 'So What']);
    expect(has('Save order')).toBe(false);
  });

  it('S13.3.1: ends', async () => {
    const items = [t1, t2, track(3, 3, 'Blue in Green')];
    await harness.navigateByUrl('/playlists/p1');
    await next();
    await answerOne({ ...playlist, trackCount: 3, ids: [2, 1, 3] });
    await answerTracks(items);

    await select(2, 1);
    button('app-playlist-page', 'Move to top').click();
    await next();
    expect(previewed()).toEqual({ ids: [1, 3, 2], dryRun: true });
    await next();
    button('app-dry-run-dialog', 'Cancel').click();
    await next();

    await select(2);
    await select(0);
    button('app-playlist-page', 'Move to bottom').click();
    await next();
    expect(previewed()).toEqual({ ids: [3, 2, 1], dryRun: true });
    await next();
    button('app-dry-run-dialog', 'Cancel').click();
    await next();
  });

  it('S13.3.1: locked', async () => {
    const locked = (label: string, reason: string) => {
      const b = button('app-playlist-page', label);
      expect(b.getAttribute('aria-disabled') ?? String(b.disabled)).toBe(
        'true',
      );
      expect(document.body.textContent).toContain(reason);
    };
    const unsaved = 'Save or discard the new order first';
    const filtered = 'Clear the search and sort to reorder';
    await visit();
    await move(0, 'down');
    await select(0);
    locked('Move to top', unsaved);
    locked('Move to bottom', unsaved);
    locked('Remove 1 from playlist', unsaved);

    for (const [url, items] of [
      ['/playlists/p1?q=what', [t2]],
      ['/playlists/p1?sort=title%2B', [t1, t2]],
    ] as const) {
      await harness.navigateByUrl(url);
      await next();
      // Changing both q and sort asks twice; the first request is cancelled.
      for (const request of http.match(isTracks)) {
        if (request.cancelled) continue;
        request.flush({
          items,
          nextPageToken: null,
          totalSize: items.length,
        });
      }
      await next();
      expect(handles().length).toBe(0);
      expect(has('Save order')).toBe(false);
      await select(0);
      locked('Move to top', filtered);
      locked('Move to bottom', filtered);
      await select(0);
    }

    await harness.navigateByUrl('/playlists/p2');
    await next();
    http
      .expectOne((r) => r.url.endsWith('/v1/playlists/p2'))
      .flush({ ...playlist, id: 'p2', kind: 'smart', query: 'loved:true' });
    await next();
    http
      .expectOne((r) => r.url.includes('/v1/playlists/p2/tracks'))
      .flush({ items: [t1, t2], nextPageToken: null, totalSize: 2 });
    await next();
    expect(handles().length).toBe(0);
    await select(0);
    expect(has('Move to top')).toBe(false);
    expect(has('Move to bottom')).toBe(false);
  });
});
