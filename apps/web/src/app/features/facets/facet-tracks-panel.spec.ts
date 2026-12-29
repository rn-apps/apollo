import { Dialog } from '@angular/cdk/dialog';
import { TestbedHarnessEnvironment } from '@angular/cdk/testing/testbed';
import { provideHttpClient } from '@angular/common/http';
import {
  HttpTestingController,
  provideHttpClientTesting,
} from '@angular/common/http/testing';
import { ApplicationInitStatus, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import {
  provideCommandRegistry,
  provideRnForgeCoreConfig,
} from '@rn-forge/ng/core';
import { provideRnfToasts } from '@rn-forge/ng-tailwind';
import { GridHarness } from '@rn-forge/ng-tailwind/testing';
import type { TrackOut } from '../../api/client';
import { provideApiClient } from '../../core/api-client';
import type { StatusFrame } from '../../core/live/frames';
import { LiveState } from '../../core/live/live-state';
import { trackEditorProviders } from '../../domain/media-editor/track-editor-providers';
import { FacetPage } from './facet-page';
import { FacetTracksPage } from './facet-tracks-page';
import { FACETS } from './facets';

const isTracks = (r: { method: string; url: string }) =>
  r.method === 'GET' && /\/v1\/facets\/genres\/tracks(\?|$)/.test(r.url);
const isSummary = (r: { method: string; url: string }) =>
  r.method === 'GET' && /\/v1\/facets\/genres\/summary(\?|$)/.test(r.url);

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

const live = {
  status: signal<StatusFrame | null>({
    worker: { state: 'running', held: 0 },
    capabilities: { library_mutation: { available: true, reason: null } },
  }),
  lastFrames: signal(new Map()),
};

describe('facet tracks panel', () => {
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
            path: 'library/genres',
            component: FacetPage,
            data: { facet: FACETS.genres },
          },
          {
            path: 'library/genres/:value',
            component: FacetTracksPage,
            data: { facet: FACETS.genres },
            providers: trackEditorProviders(),
          },
          {
            path: 'library/artists/:value',
            component: FacetTracksPage,
            data: { facet: FACETS.artists },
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
  const rows = () => [
    ...el().querySelectorAll<HTMLElement>('[role=row][data-row-index]'),
  ];

  const visit = async (url: string) => {
    await harness.navigateByUrl(url);
    await next();
  };
  const answerTracks = async (items: TrackOut[]) => {
    http.match(isSummary);
    const req = http.expectOne(isTracks);
    req.flush({ items, nextPageToken: null, totalSize: items.length });
    await next();
    return req;
  };
  const setWidth = (value: number) => {
    Object.defineProperty(window, 'innerWidth', { configurable: true, value });
    window.dispatchEvent(new Event('resize'));
  };
  beforeEach(() => setWidth(1280));
  afterEach(() => setWidth(1024));

  it('S5.4.3: tracks', async () => {
    await visit('/library/genres/Jazz');
    await answerTracks([t1, t2]);
    const grid = await TestbedHarnessEnvironment.harnessForFixture(
      harness.fixture,
      GridHarness,
    );
    const answerTrack = () => {
      for (const req of http.match((r) => r.url.endsWith('/v1/tracks/2'))) {
        req.flush(t2);
      }
      for (const req of http.match((r) => r.url.includes('/v1/fields'))) {
        req.flush({ items: [] });
      }
    };
    const loaded = async () => {
      await settle();
      await new Promise((r) => setTimeout(r, 200));
      answerTrack();
      await next();
    };

    await (await grid.getRows())[1].clickCell(1);
    await loaded();
    const panel = el().querySelector('app-details-panel')!;
    expect(panel.querySelector('h2')?.textContent?.trim()).toBe(
      'Freddie Freeloader',
    );
    expect(TestBed.inject(Router).url).not.toContain('item=');

    await (await grid.getRows())[1].doubleClickCell(1);
    await next();
    expect(TestBed.inject(Router).url).toContain('item=track:2');
    await loaded();
  });

  it('S7.4.2: artist page', async () => {
    await visit('/library/artists/Miles%20Davis');
    const isArtist = (suffix: string) => (r: { url: string }) =>
      decodeURIComponent(r.url.split('?')[0]).endsWith(suffix);
    const flush = async () => {
      for (const req of http.match(isArtist('/albumartist/tracks'))) {
        req.flush({ items: [t1], nextPageToken: null, totalSize: 1 });
      }
      http.match(isArtist('/albumartist/summary'));
      for (const req of http.match(isArtist('/artists/Miles Davis'))) {
        req.flush({ exists: false, artistType: 'unknown', noSplit: false });
      }
      await next();
    };
    await flush();
    [...el().querySelectorAll('button')]
      .find((b) => b.textContent?.trim() === 'Edit artist')!
      .click();
    await next();
    await flush();
    const drawer = document.body.querySelector('app-media-editor-panel')!;
    expect(drawer.querySelector('h2')?.textContent?.trim()).toBe('Miles Davis');
    expect(drawer.querySelector('app-annotation-form')).not.toBeNull();
    expect(TestBed.inject(Router).url).toContain('item=artist');
    TestBed.inject(Dialog).closeAll();
  });
});
