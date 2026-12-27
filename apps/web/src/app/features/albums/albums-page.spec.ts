import { provideHttpClient } from '@angular/common/http';
import {
  HttpTestingController,
  provideHttpClientTesting,
  TestRequest,
} from '@angular/common/http/testing';
import { ApplicationInitStatus, Component } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { Invalidation } from '@rn-forge/ng/core';
import type { AlbumOut } from '../../api/client';
import { provideApiClient } from '../../core/api-client';
import { AlbumsPage } from './albums-page';

@Component({
  imports: [AlbumsPage],
  template: `<app-albums-page style="height: 400px" />`,
})
class Host {}

@Component({ template: '' })
class Blank {}

function album(id: string, extra: Partial<AlbumOut> = {}): AlbumOut {
  return {
    id,
    album: `Album ${id}`,
    albumartist: `Artist ${id}`,
    genre: 'Jazz',
    year: 1999,
    trackCount: 11,
    discCount: 2,
    totalLength: 100,
    formats: ['FLAC'],
    comp: false,
    needsReviewCount: 0,
    missingCount: 0,
    ...extra,
  };
}

const isList = (r: { method: string; url: string }) =>
  r.method === 'GET' && r.url.includes('/v1/albums');

const param = (req: TestRequest, name: string) =>
  new URL(req.request.urlWithParams, 'http://apollo.local').searchParams.get(
    name,
  );

describe('albums page', () => {
  let http: HttpTestingController;
  let fixture: ComponentFixture<unknown>;

  beforeAll(() => {
    HTMLElement.prototype.scrollTo ??= () => undefined;
  });

  beforeEach(async () => {
    TestBed.configureTestingModule({
      providers: [
        provideRouter([
          { path: 'albums', component: Host },
          { path: 'albums/:id', component: Blank },
          { path: 'jobs', component: Blank },
        ]),
        provideHttpClient(),
        provideHttpClientTesting(),
        ...provideApiClient(),
      ],
    });
    await TestBed.inject(ApplicationInitStatus).donePromise;
    http = TestBed.inject(HttpTestingController);
  });

  afterEach(() => http.verify());

  const settle = async () => {
    for (let i = 0; i < 4; i++) {
      fixture.detectChanges();
      await fixture.whenStable();
    }
  };
  const tick = () => new Promise((r) => setTimeout(r));
  const mount = async (url = '/albums') => {
    const harness = await RouterTestingHarness.create();
    await harness.navigateByUrl(url);
    fixture = harness.fixture;
    await settle();
  };
  const listRequest = async (): Promise<TestRequest> => {
    await tick();
    const req = http.expectOne(isList);
    await settle();
    return req;
  };
  const answer = async (
    items: AlbumOut[],
    nextPageToken: string | null = null,
  ) => {
    const req = await listRequest();
    req.flush({ items, nextPageToken, totalSize: items.length });
    await settle();
    return req;
  };
  const el = () => fixture.nativeElement as HTMLElement;
  const rows = () => [
    ...el().querySelectorAll<HTMLElement>('[role=row][data-row-index]'),
  ];
  const cells = (row: HTMLElement) =>
    [...row.querySelectorAll('[role=gridcell]')].map((c) =>
      c.textContent?.trim(),
    );
  const header = (name: string) =>
    [...el().querySelectorAll<HTMLElement>('[role=columnheader]')].find(
      (h) => h.textContent?.trim() === name,
    ) as HTMLElement;

  it('S5.3.2: lists albums', async () => {
    await mount();
    const first = await listRequest();
    expect(first.request.urlWithParams).toContain('pageSize=100');
    expect(first.request.urlWithParams).not.toContain('pageToken');
    first.flush({
      items: [album('a1')],
      nextPageToken: 't2',
      totalSize: 2,
    });
    await settle();
    const second = await listRequest();
    expect(second.request.urlWithParams).toContain('pageToken=t2');
    second.flush({
      items: [album('a2', { genre: null, year: null })],
      nextPageToken: null,
      totalSize: 2,
    });
    await settle();
    expect(rows().map(cells)).toEqual([
      ['Artist a1', 'Album a1', '1999', 'Jazz', '11', '2'],
      ['Artist a2', 'Album a2', '—', '—', '11', '2'],
    ]);
  });

  it('S5.3.2: filter', async () => {
    await mount();
    await answer([album('a1')]);
    const input = el().querySelector('input[type=search]') as HTMLInputElement;
    input.value = 'genres:Jazz';
    input.dispatchEvent(new Event('input'));
    el()
      .querySelector('form[role=search]')
      ?.dispatchEvent(new Event('submit', { cancelable: true }));
    await settle();
    const req = await answer([album('a1')]);
    expect(param(req, 'q')).toBe('genres:Jazz');
    expect(
      TestBed.inject(Router).parseUrl(TestBed.inject(Router).url).queryParams,
    ).toEqual({ q: 'genres:Jazz' });
  });

  it('S5.3.2: sort', async () => {
    await mount();
    await answer([album('a1')]);
    const click = async () => {
      (header('Year').querySelector('button') as HTMLButtonElement).click();
      await settle();
    };

    await click();
    const first = await answer([album('a1')]);
    expect(param(first, 'sort')).toBe('year-');
    expect(header('Year').getAttribute('aria-sort')).toBe('descending');

    await click();
    const second = await answer([album('a1')]);
    expect(param(second, 'sort')).toBe('year+');
    expect(header('Year').getAttribute('aria-sort')).toBe('ascending');
  });

  it('S5.3.2: opens album', async () => {
    await mount();
    await answer([album('a1')]);
    const row = rows()[0];
    row.click();
    await settle();
    row.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }),
    );
    await settle();
    expect(TestBed.inject(Router).url).toBe('/albums/a1');
  });

  it('S5.3.2: empty', async () => {
    await mount();
    await answer([]);
    expect(el().textContent).toContain('No albums');
    const link = [...el().querySelectorAll('a')].find(
      (a) => a.textContent?.trim() === 'Scan the library on Jobs',
    );
    expect(link?.getAttribute('href')).toBe('/jobs');
  });

  const heading = () =>
    el().querySelector<HTMLElement>('rnf-empty-state [rnfStateHeading]');
  const jobsLink = () => el().querySelector('rnf-empty-state a[href="/jobs"]');

  it('S5.3.4: empty slots', async () => {
    await mount();
    await answer([]);
    expect(heading()?.textContent?.trim()).toBe('No albums');
    expect(heading()?.closest('.rnf-state-body')).toBeNull();
    expect(jobsLink()?.textContent?.trim()).toBe('Scan the library on Jobs');
    expect(jobsLink()?.closest('.rnf-state-actions')).not.toBeNull();
  });

  it('S5.3.4: no match', async () => {
    await mount('/albums?q=zzz');
    await answer([]);
    expect(heading()?.textContent?.trim()).toBe('No albums match');
    expect(heading()?.closest('.rnf-state-body')).toBeNull();
    expect(jobsLink()).toBeNull();
  });

  it('S5.1.4: other lists (albums)', async () => {
    await mount('/albums?q=jazz&sort=year-');
    await answer([album('a1')]);

    TestBed.inject(Invalidation).invalidate('albums');
    await settle();
    const req = await answer([album('a1', { album: 'Renamed' })]);

    expect(param(req, 'q')).toBe('jazz');
    expect(param(req, 'sort')).toBe('year-');
    expect(cells(rows()[0])[1]).toBe('Renamed');
  });

  it('S4.2.8: albums too', async () => {
    await mount();
    await answer([album('a1')]);
    const field = el().querySelector('rnf-field')!;
    const input = field.querySelector('input') as HTMLInputElement;
    expect(input.placeholder).toBe('Filter by artist or album');
    expect(field.querySelector('.rnf-field-label')?.textContent?.trim()).toBe(
      'Filter albums',
    );
    expect(field.classList).toContain('[&>.rnf-field-label]:sr-only');
    expect(field.classList).toContain('max-w-[480px]');
    const search = el().querySelector('form[role=search] button[type=submit]');
    expect(search?.getAttribute('data-variant')).not.toBe('primary');
  });

  it('S2.8.1: albums meta', async () => {
    await mount();
    const meta = () =>
      el().querySelector('[data-testid=hero-meta]')?.textContent?.trim();
    const first = await listRequest();
    expect(meta()).toBe('');
    first.flush({
      items: [album('a1')],
      nextPageToken: null,
      totalSize: 1234,
    });
    await settle();
    expect(meta()).toBe('1,234 albums');

    const input = el().querySelector('input[type=search]') as HTMLInputElement;
    input.value = 'year:[';
    input.dispatchEvent(new Event('input'));
    el()
      .querySelector('form[role=search]')
      ?.dispatchEvent(new Event('submit', { cancelable: true }));
    await settle();
    (await listRequest()).flush(
      {
        type: '/problems/invalid-query',
        title: 'Invalid query',
        status: 400,
        detail: 'That filter is not valid',
      },
      {
        status: 400,
        statusText: 'Bad Request',
        headers: { 'Content-Type': 'application/problem+json' },
      },
    );
    await settle();
    await tick();
    await settle();
    expect(meta()).toBe('');
  });
});
