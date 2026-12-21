import { TestbedHarnessEnvironment } from '@angular/cdk/testing/testbed';
import { provideHttpClient } from '@angular/common/http';
import {
  HttpTestingController,
  provideHttpClientTesting,
  TestRequest,
} from '@angular/common/http/testing';
import { ApplicationInitStatus } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { provideRnfToasts } from '@rn-forge/ng-tailwind';
import { GridHarness } from '@rn-forge/ng-tailwind/testing';
import type { TrackOut } from '../../api/client';
import { provideApiClient } from '../../core/api-client';
import { NAV_ITEMS } from '../../shell/navigation';
import { SongsPage } from './songs-page';
import { toRow } from './tracks-source';

const isTracks = (r: { method: string; url: string }) =>
  r.method === 'GET' && r.url.includes('/v1/tracks');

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
    TestBed.configureTestingModule({
      providers: [
        provideRouter([
          { path: 'library', component: SongsPage },
          { path: 'jobs', component: SongsPage },
        ]),
        provideHttpClient(),
        provideHttpClientTesting(),
        ...provideApiClient(),
        provideRnfToasts({ closeLabel: 'Dismiss' }),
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
    const req: TestRequest = http.expectOne(isTracks);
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
    http.expectNone(isTracks);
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
});
