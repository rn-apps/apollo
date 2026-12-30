import { Dialog } from '@angular/cdk/dialog';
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
  provideCommandRegistry,
  provideRnForgeCoreConfig,
} from '@rn-forge/ng/core';
import { provideRnfToasts, RnfToasts } from '@rn-forge/ng-tailwind';
import type { PlaylistDetailOut } from '../../api/client';
import { provideApiClient } from '../../core/api-client';
import type { StatusFrame } from '../../core/live/frames';
import { LiveState } from '../../core/live/live-state';
import { trackEditorProviders } from '../../domain/media-editor/track-editor-providers';
import { PlaylistPage } from './playlist-page';

const playlist: PlaylistDetailOut = {
  id: 'p1',
  name: 'Late night',
  kind: 'static',
  trackCount: 0,
  ids: [],
  query: null,
  description: null,
  exportPath: null,
  fromApple: false,
  appleImportedAt: null,
  createdAt: '2026-01-01T00:00:00Z',
  updatedAt: '2026-01-01T00:00:00Z',
};

const live = {
  status: signal<StatusFrame | null>({
    worker: { state: 'running', held: 0 },
    capabilities: { library_mutation: { available: true, reason: null } },
  }),
  lastFrames: signal(new Map()),
};

const file = '/music/Playlists/Late night.m3u8';

describe('playlist export', () => {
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
  });

  afterEach(() => TestBed.inject(Dialog).closeAll());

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
  const button = (scope: string, label: string) =>
    [
      ...document.body.querySelectorAll<HTMLButtonElement>(`${scope} button`),
    ].find((b) => b.textContent?.trim() === label)!;

  /** Answers whatever reads are waiting: the playlist and its tracks. */
  const answerReads = async () => {
    for (const request of http.match((r) => r.method === 'GET')) {
      if (request.cancelled) continue;
      request.flush(
        /\/tracks(\?|$)/.test(request.request.url)
          ? { items: [], nextPageToken: null, totalSize: 0 }
          : playlist,
      );
    }
    await next();
  };

  const exportFrom = async (scope: string) => {
    const isExport = { method: 'POST', url: '/v1/playlists/p1/export' };
    const toasted = vi.spyOn(TestBed.inject(RnfToasts), 'show');
    toasted.mockClear();
    button(scope, 'Export M3U8').click();
    await next();
    const preview = http.expectOne(isExport);
    expect(preview.request.body).toEqual({ dryRun: true });
    preview.flush({
      affected: 1,
      truncated: false,
      planToken: 'tok',
      refusals: [],
      items: [
        {
          id: 0,
          path: 'Playlist: Late night',
          before: { file: null },
          after: { file, tracks: 0 },
        },
      ],
    });
    await next();
    expect(
      document.body.querySelector('app-dry-run-dialog')?.textContent,
    ).toContain(file);
    button('app-dry-run-dialog', 'Apply').click();
    await next();
    const apply = http.expectOne(isExport);
    expect(apply.request.body).toEqual({ dryRun: false, planToken: 'tok' });
    apply.flush({ path: file, tracks: 0, batchId: 'b1' });
    await next();
    await answerReads();
    expect(toasted).toHaveBeenCalledWith(
      expect.objectContaining({ message: `Exported ${file}` }),
    );
  };

  it('S13.4.1: export', async () => {
    await harness.navigateByUrl('/playlists/p1');
    await next();
    await answerReads();
    await answerReads();
    await exportFrom('app-playlist-page');

    button('app-playlist-page', 'Edit playlist').click();
    await next();
    await answerReads();
    await answerReads();
    await exportFrom('app-playlist-form');
  });
});
