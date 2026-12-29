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

describe('playlist page', () => {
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

  it('S13.1.3: page', async () => {
    await visit();
    expect(el().querySelector('h1')?.textContent?.trim()).toBe('Late night');
    expect(el().textContent).toContain('Manual playlist · 2 tracks');
    const headers = (await (await grid()).getHeaders()).map((h) => h.trim());
    expect(headers).toEqual(['#', 'Title', 'Album', 'Length']);
    expect(
      rows().map((r) =>
        [...r.querySelectorAll('[role=gridcell]')]
          .slice(1, 3)
          .map((c) => c.textContent?.trim()),
      ),
    ).toEqual([
      ['1', 'Freddie Freeloader Miles Davis'],
      ['2', 'So What Miles Davis'],
    ]);

    await harness.navigateByUrl('/playlists/gone');
    await next();
    http
      .expectOne((r) => r.url.endsWith('/v1/playlists/gone'))
      .flush(
        {
          type: '/problems/not-found',
          title: 'Error',
          status: 404,
          detail: 'No such playlist',
        },
        {
          status: 404,
          statusText: 'Error',
          headers: { 'Content-Type': 'application/problem+json' },
        },
      );
    await next();
    expect(el().textContent).toContain('This playlist no longer exists');
    expect(el().querySelector('app-workspace')).toBeNull();
    const link = [...el().querySelectorAll('a')].find(
      (a) => a.textContent?.trim() === 'All playlists',
    );
    expect(link?.getAttribute('href')).toBe('/playlists');
  });

  it('S13.1.3: remove', async () => {
    await visit();
    const gridRows = await (await grid()).getRows();
    await gridRows[0].toggleCheckbox();
    await gridRows[1].toggleCheckbox();
    await settle();
    button('app-playlist-page', 'Remove 2 from playlist').click();
    await next();

    const isRemove = {
      method: 'POST',
      url: '/v1/playlists/p1/tracks/remove',
    };
    const preview = http.expectOne(isRemove);
    expect(preview.request.body).toEqual({ ids: [2, 1], dryRun: true });
    preview.flush({
      affected: 1,
      truncated: false,
      planToken: 'tok',
      refusals: [],
      items: [
        {
          id: 0,
          path: 'Playlist: Late night',
          before: { tracks: 2 },
          after: { tracks: 0 },
        },
      ],
    });
    await next();
    button('app-dry-run-dialog', 'Apply').click();
    await next();
    const apply = http.expectOne(isRemove);
    expect(apply.request.body).toEqual({
      ids: [2, 1],
      dryRun: false,
      planToken: 'tok',
    });
    apply.flush({ batchId: 'b1', playlistId: 'p1' });
    await next();
    await answerOne({ ...playlist, trackCount: 0 });
    await answerTracks([]);
    expect(rows()).toEqual([]);
    expect(el().textContent).toContain('Manual playlist · 0 tracks');
  });

  it('S13.1.3: empty', async () => {
    await visit([]);
    expect(el().textContent).toContain('No tracks in this playlist.');
    expect(el().textContent).toContain(
      'Use Add to playlist on Songs, Search or any track list.',
    );
    const link = el().querySelector('[data-testid=workspace-empty-link]');
    expect(link?.textContent?.trim()).toBe('Search the library');
    expect(link?.getAttribute('href')).toBe('/searches');
  });

  it('S13.2.1: edit', async () => {
    const smart: PlaylistDetailOut = {
      ...playlist,
      kind: 'smart',
      query: 'loved:true',
    };
    await harness.navigateByUrl('/playlists/p1');
    await next();
    await answerOne(smart);
    await answerTracks([t1, t2]);
    expect(el().textContent).toContain('Smart playlist · 2 tracks');
    expect(el().textContent).not.toContain('Save as playlist');
    await (await (await grid()).getRows())[0].toggleCheckbox();
    await settle();
    expect(el().textContent).toContain('1 selected');
    expect(el().textContent).not.toContain('from playlist');

    TestBed.runInInjectionContext(() => injectInvalidation()).invalidate(
      'tracks',
    );
    await next();
    await answerOne({ ...smart, trackCount: 1 });
    await answerTracks([t1]);
    expect(el().textContent).toContain('Smart playlist · 1 track');
  });

  it('S13.2.1: edit (empty)', async () => {
    await harness.navigateByUrl('/playlists/p1');
    await next();
    await answerOne({
      ...playlist,
      kind: 'smart',
      query: 'loved:true',
      trackCount: 0,
    });
    await answerTracks([]);
    expect(el().textContent).toContain('No tracks match this query');
    expect(el().querySelector('[data-testid=workspace-empty-hint]')).toBeNull();
    expect(el().querySelector('[data-testid=workspace-empty-link]')).toBeNull();
  });
});
