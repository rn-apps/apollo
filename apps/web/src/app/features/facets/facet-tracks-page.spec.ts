import { TestbedHarnessEnvironment } from '@angular/cdk/testing/testbed';
import { provideHttpClient } from '@angular/common/http';
import {
  HttpTestingController,
  provideHttpClientTesting,
  TestRequest,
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
import { Player } from '../../domain/player/player';
import { FacetPage } from './facet-page';
import { FacetTracksPage } from './facet-tracks-page';
import { FACETS } from './facets';

const isList = (r: { method: string; url: string }) =>
  r.method === 'GET' && /\/v1\/facets\/genres(\?|$)/.test(r.url);
const isTracks = (r: { method: string; url: string }) =>
  r.method === 'GET' && /\/v1\/facets\/genres\/tracks(\?|$)/.test(r.url);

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

const param = (req: TestRequest, name: string) =>
  new URL(req.request.urlWithParams, 'http://apollo.local').searchParams.get(
    name,
  );

describe('facet tracks page', () => {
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
  const h1 = () => el().querySelector('h1')?.textContent?.trim();
  const rows = () => [
    ...el().querySelectorAll<HTMLElement>('[role=row][data-row-index]'),
  ];

  const visit = async (url: string) => {
    await harness.navigateByUrl(url);
    await next();
  };
  const answerList = async (values: string[]) => {
    http.expectOne(isList).flush({
      field: 'genres',
      truncated: false,
      values: values.map((value) => ({ value, count: 1 })),
    });
    await next();
  };
  const answerTracks = async (items: TrackOut[]) => {
    const req = http.expectOne(isTracks);
    req.flush({ items, nextPageToken: null, totalSize: items.length });
    await next();
    return req;
  };
  const click = async (value: string) => {
    const link = [
      ...el().querySelectorAll<HTMLAnchorElement>('[data-testid=facet-link]'),
    ].find((a) => a.textContent?.trim() === value);
    link?.click();
    await next();
  };

  it('S5.4.2: drills down', async () => {
    await visit('/library/genres');
    await answerList(['Jazz', 'Rock']);
    await click('Jazz');
    expect(TestBed.inject(Router).url).toBe('/library/genres/Jazz');
    const req = await answerTracks([t1]);
    expect(param(req, 'value')).toBe('Jazz');
    expect(h1()).toBe('Jazz');
  });

  it('S5.4.2: encoded values', async () => {
    for (const value of ['R&B/Soul 100%', 'Jazz (Fusion)', 'A;b=c?#']) {
      await visit('/library/genres');
      await answerList([value]);
      await click(value);
      const req = await answerTracks([t1]);
      expect(param(req, 'value')).toBe(value);
      expect(h1()).toBe(value);
    }
  });

  it('S5.4.2: another value', async () => {
    await visit('/library/genres/Jazz');
    await answerTracks([t1]);
    await visit('/library/genres/Rock');
    const req = await answerTracks([t2]);
    expect(param(req, 'value')).toBe('Rock');
    expect(h1()).toBe('Rock');
  });

  it('S4.2.10: play selection', async () => {
    const play = vi
      .spyOn(TestBed.inject(Player), 'play')
      .mockImplementation(() => undefined);
    await visit('/library/genres/Jazz');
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
      await visit('/library/genres/Jazz');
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

  it('S5.4.2: opens editor', async () => {
    await visit('/library/genres/Jazz');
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
});
