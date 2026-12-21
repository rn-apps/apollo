import { TestbedHarnessEnvironment } from '@angular/cdk/testing/testbed';
import { provideHttpClient } from '@angular/common/http';
import {
  HttpTestingController,
  provideHttpClientTesting,
  TestRequest,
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
import { NAV_ITEMS } from '../../shell/navigation';
import { SongsPage } from './songs-page';
import { songsProviders } from './songs-providers';
import { toRow } from './tracks-source';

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
const t3 = track(3, 'Three', 'Cy', 'Third');
const empty = { items: [], nextPageToken: null, totalSize: 0 };

describe('songs page', () => {
  let http: HttpTestingController;

  beforeEach(async () => {
    localStorage.clear();
    TestBed.configureTestingModule({
      providers: [
        provideRouter([
          {
            path: 'library',
            component: SongsPage,
            providers: songsProviders(),
          },
          { path: 'jobs', component: SongsPage },
        ]),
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

  const open = async (
    url: string,
    body: {
      items: TrackOut[];
      nextPageToken: string | null;
      totalSize?: number;
    },
  ) => {
    const harness = await RouterTestingHarness.create();
    (harness.fixture.nativeElement as HTMLElement).style.cssText =
      'height: 400px; display: block';
    await harness.navigateByUrl(url, SongsPage);
    await settle(harness.fixture);
    await new Promise((r) => setTimeout(r));
    const req: TestRequest = http.expectOne(isList);
    req.flush(body);
    await settle(harness.fixture);
    return { harness, req };
  };

  it('S5.1.2: lists tracks', async () => {
    const { harness, req } = await open('/library', {
      items: [t1, t2, t3],
      nextPageToken: null,
      totalSize: 3,
    });
    const params = new URL(req.request.urlWithParams, 'http://x').searchParams;
    expect(params.get('pageSize')).toBe('100');
    expect(params.has('pageToken')).toBe(false);
    const grid = await TestbedHarnessEnvironment.harnessForFixture(
      harness.fixture,
      GridHarness,
    );
    const rows = await grid.getRows();
    expect(rows).toHaveLength(3);
    const cells = await rows[0].getCellTexts();
    expect(cells[0]).toContain('One');
    expect(cells[1]).toContain('Ann');
    expect(cells[2]).toContain('First');
    const headers = await grid.getHeaders();
    expect(headers[0]).toContain('Title');
    expect(headers[1]).toContain('Artist');
    expect(headers[2]).toContain('Album');
    await settle(harness.fixture);
    http.expectNone(isList);
  });

  it('S5.1.2: empty library', async () => {
    const { harness } = await open('/library', empty);
    const el = harness.fixture.nativeElement as HTMLElement;
    expect(
      el.querySelector('[data-testid=workspace-empty]')?.textContent?.trim(),
    ).toBe('No tracks yet');
    const link = el.querySelector('[data-testid=workspace-empty-link]');
    expect(link?.textContent?.trim()).toBe('Scan the library on Jobs');
    expect(link?.getAttribute('href')).toBe('/jobs');
  });

  it('S5.1.2: url state', async () => {
    const { req } = await open('/library?q=artist:X&sort=title%2B', empty);
    expect(req.request.urlWithParams).toContain('sort=title%2B');
    expect(
      new URL(req.request.urlWithParams, 'http://x').searchParams.get('q'),
    ).toBe('artist:X');
  });

  it('S5.1.2: one name', async () => {
    const { harness } = await open('/library', empty);
    const el = harness.fixture.nativeElement as HTMLElement;
    expect(el.querySelector('h1')?.textContent?.trim()).toBe('Songs');
    expect(el.querySelector('[aria-current=page]')?.textContent?.trim()).toBe(
      'Songs',
    );
    expect(
      NAV_ITEMS.some((i) => i.href === '/library' && i.label === 'Songs'),
    ).toBe(true);
  });

  it('S5.1.2: tracks source', () => {
    const row = toRow({
      id: 7,
      title: 'A',
      path: '/m/a.flac',
      year: 1999,
      length: 200,
      genres: ['Jazz'],
    });
    expect(row.target).toEqual({ kind: 'track', id: 7 });
    expect(row.values['artist']).toBeNull();
    expect(row.values['year']).toBe(1999);
    expect(row.values['genres']).toEqual(['Jazz']);
  });

  const panelH2 = () => document.body.querySelector('h2')?.textContent?.trim();

  const answerEditor = async (
    harness: RouterTestingHarness,
    id: number,
    body: Record<string, unknown>,
    descriptors: Record<string, unknown>[],
  ) => {
    await settle(harness.fixture);
    await new Promise((r) => setTimeout(r));
    http.expectOne((r) => r.url.endsWith(`/v1/tracks/${id}`)).flush(body);
    http
      .expectOne((r) => r.url.includes('/v1/fields'))
      .flush({
        items: descriptors,
      });
    await settle(harness.fixture);
    await new Promise((r) => setTimeout(r));
    await settle(harness.fixture);
  };

  const desc = (name: string, kind: string, label: string, order: number) => ({
    name,
    label,
    kind,
    group: 'identity',
    order,
  });

  it('S5.1.3: opens editor', async () => {
    const { harness } = await open('/library', {
      items: [t1, t2],
      nextPageToken: null,
      totalSize: 2,
    });
    const grid = await TestbedHarnessEnvironment.harnessForFixture(
      harness.fixture,
      GridHarness,
    );
    await (await grid.getRows())[1].click();
    await settle(harness.fixture);
    (harness.fixture.nativeElement as HTMLElement)
      .querySelector('[role=row][data-row-index="1"]')
      ?.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }),
      );
    await answerEditor(harness, 2, t2 as Record<string, unknown>, [
      desc('title', 'text', 'Title', 1),
    ]);
    expect(TestBed.inject(Router).url).toContain('item=track:2');
    expect(panelH2()).toBe('Two');
  });

  it('S5.1.3: opens editor from url', async () => {
    const harness = await RouterTestingHarness.create();
    (harness.fixture.nativeElement as HTMLElement).style.cssText =
      'height: 400px; display: block';
    await harness.navigateByUrl('/library?item=track:1', SongsPage);
    await settle(harness.fixture);
    await new Promise((r) => setTimeout(r));
    http.expectOne(isList).flush({ items: [t1, t2], nextPageToken: null });
    await answerEditor(harness, 1, t1 as Record<string, unknown>, [
      desc('title', 'text', 'Title', 1),
    ]);
    expect(panelH2()).toBe('One');
  });

  it('S5.1.3: load only', async () => {
    const { harness } = await open('/library?item=track:1', {
      items: [t1],
      nextPageToken: null,
      totalSize: 1,
    });
    await answerEditor(harness, 1, { ...t1, genres: ['Jazz', 'Blues'] }, [
      desc('title', 'text', 'Title', 1),
      desc('genres', 'list', 'Genres', 2),
    ]);
    const labels = Array.from(document.body.querySelectorAll('label')).map(
      (l) => l.textContent?.trim(),
    );
    expect(labels).toEqual(expect.arrayContaining(['Title', 'Genres']));
    const title = Array.from(
      document.body.querySelectorAll<HTMLInputElement>(
        'app-media-tags-form input',
      ),
    ).find((i) => i.value === 'One');
    expect(title).toBeTruthy();
    const text = document.body.querySelector('rnf-chips-input')?.textContent;
    expect(text).toContain('Jazz');
    expect(text).toContain('Blues');
  });
});
