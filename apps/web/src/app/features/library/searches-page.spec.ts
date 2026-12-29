import { TestbedHarnessEnvironment } from '@angular/cdk/testing/testbed';
import { provideHttpClient } from '@angular/common/http';
import {
  HttpTestingController,
  provideHttpClientTesting,
} from '@angular/common/http/testing';
import { ApplicationInitStatus } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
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
import { Player } from '../../domain/player/player';
import { SearchesPage } from './searches-page';
import { trackEditorProviders } from '../../domain/media-editor/track-editor-providers';

const isList = (r: { method: string; url: string }) =>
  r.method === 'GET' && /\/v1\/tracks(\?|$)/.test(r.url);

const track = (
  id: number,
  title: string,
  artist: string,
  album: string,
): TrackOut => ({
  id,
  path: `/m/${id}.flac`,
  title,
  artist,
  album,
});

const t1 = track(1, 'One', 'Ann', 'First');
const t2 = track(2, 'Two', 'Bob', 'Second');

describe('searches page', () => {
  let http: HttpTestingController;

  beforeEach(async () => {
    localStorage.clear();
    TestBed.configureTestingModule({
      providers: [
        provideRouter([{ path: 'searches', component: SearchesPage }]),
        provideHttpClient(),
        provideHttpClientTesting(),
        ...provideApiClient(),
        provideCommandRegistry({}),
        provideRnfToasts({ closeLabel: 'Dismiss' }),
        provideRnForgeCoreConfig({ appName: 'apollo' }),
      ],
    });
    await TestBed.inject(ApplicationInitStatus).donePromise;
    http = TestBed.inject(HttpTestingController);
  });

  afterEach(() => http.verify());

  const settle = async (fixture: ComponentFixture<unknown>) => {
    for (let i = 0; i < 4; i++) {
      fixture.detectChanges();
      await fixture.whenStable();
    }
  };

  const mount = async (url: string) => {
    const harness = await RouterTestingHarness.create();
    (harness.fixture.nativeElement as HTMLElement).style.cssText =
      'height: 400px; display: block';
    await harness.navigateByUrl(url, SearchesPage);
    await settle(harness.fixture);
    await new Promise((r) => setTimeout(r));
    return harness;
  };

  it('S5.2.2: route', async () => {
    const harness = await mount('/searches');
    expect(http.match(isList)).toHaveLength(0);
    const el: HTMLElement = harness.fixture.nativeElement;
    expect(
      el.querySelector('[data-testid=workspace-empty]')?.textContent?.trim(),
    ).toBe('Nothing searched yet');
    const input = el.querySelector('input[type=search]');
    expect(input).not.toBeNull();
    expect(input?.getAttribute('placeholder')).toBe('Search the library…');
  });

  it('S5.2.2: reload', async () => {
    const harness = await mount('/searches?q=artist:X&sort=title%2B');
    const req = http.expectOne(isList);
    const params = new URL(req.request.urlWithParams, 'http://x').searchParams;
    expect(params.get('q')).toBe('artist:X');
    expect(params.get('sort')).toBe('title+');
    req.flush({ items: [t1, t2], nextPageToken: null, totalSize: 2 });
    await settle(harness.fixture);
    const grid = await TestbedHarnessEnvironment.harnessForFixture(
      harness.fixture,
      GridHarness,
    );
    expect(await grid.getRows()).toHaveLength(2);
    const el: HTMLElement = harness.fixture.nativeElement;
    expect(
      el.querySelector('[data-testid=workspace-count]')?.textContent?.trim(),
    ).toBe('2 matches');
  });

  it('S4.2.10: play selection', async () => {
    const play = vi
      .spyOn(TestBed.inject(Player), 'play')
      .mockImplementation(() => undefined);
    const harness = await mount('/searches?q=artist:X');
    http
      .expectOne(isList)
      .flush({ items: [t1, t2], nextPageToken: null, totalSize: 2 });
    await settle(harness.fixture);
    const grid = await TestbedHarnessEnvironment.harnessForFixture(
      harness.fixture,
      GridHarness,
    );
    const rows = await grid.getRows();
    await rows[1].toggleCheckbox();
    await rows[0].toggleCheckbox();
    await settle(harness.fixture);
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
    await settle(harness.fixture);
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
      TestBed.inject(Router).resetConfig([
        {
          path: 'searches',
          component: SearchesPage,
          providers: trackEditorProviders(),
        },
      ]);
      const harness = await mount('/searches?q=artist:X');
      http
        .expectOne(isList)
        .flush({ items: [t1, t2], nextPageToken: null, totalSize: 2 });
      await settle(harness.fixture);
      const root = harness.fixture.nativeElement as HTMLElement;
      root
        .querySelector<HTMLElement>(
          '[role=row][data-row-index="1"] [data-testid=title-cell]',
        )!
        .click();
      await settle(harness.fixture);
      await new Promise((r) => setTimeout(r, 200));
      await settle(harness.fixture);
      http.expectOne((r) => r.url.endsWith('/v1/tracks/2')).flush(t2);
      for (const req of http.match((r) => r.url.includes('/v1/fields'))) {
        req.flush({ items: [] });
      }
      await settle(harness.fixture);
      expect(
        root.querySelector('app-details-panel h2')?.textContent?.trim(),
      ).toBe(t2.title);
      expect(root.querySelector('rnf-toolbar')).toBeNull();
    } finally {
      setWidth(width);
    }
  });

  it('S5.2.2: copy link', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', {
      value: { writeText },
      configurable: true,
    });
    const harness = await mount('/searches?q=artist:X&sort=title%2B');
    http
      .expectOne(isList)
      .flush({ items: [t1, t2], nextPageToken: null, totalSize: 2 });
    await settle(harness.fixture);
    const el: HTMLElement = harness.fixture.nativeElement;
    const button = Array.from(el.querySelectorAll('button')).find(
      (b) => b.textContent?.trim() === 'Copy link',
    );
    button!.click();
    await harness.fixture.whenStable();
    expect(writeText).toHaveBeenCalledTimes(1);
    const href = writeText.mock.calls[0][0] as string;
    expect(href.startsWith('http')).toBe(true);
    const decoded = decodeURIComponent(href);
    expect(decoded).toContain('/searches?q=artist:X');
    expect(decoded).toContain('sort=title+');
  });

  it('S2.9.1: context line (search)', async () => {
    const harness = await mount('/searches');
    const el: HTMLElement = harness.fixture.nativeElement;
    expect(
      el.querySelector('[data-testid=hero-meta]')?.textContent?.trim(),
    ).toBe("Search with a beets query, such as genres:'Jazz' year:1990..2000");
  });
});
