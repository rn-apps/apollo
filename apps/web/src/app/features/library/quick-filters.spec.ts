import { provideHttpClient } from '@angular/common/http';
import {
  HttpTestingController,
  provideHttpClientTesting,
  TestRequest,
} from '@angular/common/http/testing';
import { ApplicationInitStatus } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { provideRnForgeCoreConfig } from '@rn-forge/ng/core';
import { provideApiClient } from '../../core/api-client';
import { QuickFilters } from './quick-filters';

const isFacet = (field: string) => (r: { method: string; url: string }) =>
  r.method === 'GET' && new RegExp(`/v1/facets/${field}(\\?|$)`).test(r.url);

const answer = (field: string, values: [string, number][]) => ({
  field,
  truncated: false,
  total: values.length,
  values: values.map(([value, count]) => ({ value, count })),
});

const params = (req: TestRequest) =>
  new URL(req.request.urlWithParams, 'http://x').searchParams;

describe('quick filters', () => {
  let http: HttpTestingController;
  let harness: RouterTestingHarness;

  beforeEach(async () => {
    TestBed.configureTestingModule({
      providers: [
        provideRouter([{ path: 'library', component: QuickFilters }]),
        provideHttpClient(),
        provideHttpClientTesting(),
        ...provideApiClient(),
        provideRnForgeCoreConfig({ appName: 'apollo' }),
      ],
    });
    await TestBed.inject(ApplicationInitStatus).donePromise;
    http = TestBed.inject(HttpTestingController);
    harness = await RouterTestingHarness.create();
    await harness.navigateByUrl('/library', QuickFilters);
  });

  afterEach(() => http.verify());

  const next = async () => {
    for (let i = 0; i < 4; i++) {
      harness.fixture.detectChanges();
      await harness.fixture.whenStable();
    }
    await new Promise((r) => setTimeout(r));
    harness.fixture.detectChanges();
  };
  const wait = async () => {
    await new Promise((r) => setTimeout(r, 250));
    await next();
  };
  const el = () => harness.fixture.nativeElement as HTMLElement;
  const section = (title: string) =>
    Array.from(el().querySelectorAll('section')).find(
      (s) => s.querySelector('h2')?.textContent?.trim() === title,
    )!;
  const shown = (title: string) =>
    Array.from(section(title).querySelectorAll('li')).map((li) => [
      li.querySelector('button')?.textContent?.trim(),
      Number(li.querySelector('[data-testid=facet-count]')?.textContent),
    ]);
  const type = (title: string, text: string) => {
    const input = section(title).querySelector('input')!;
    input.value = text;
    input.dispatchEvent(new Event('input'));
  };
  const flushBoth = async () => {
    await next();
    const genres = http.expectOne(isFacet('genres'));
    const artists = http.expectOne(isFacet('albumartist'));
    genres.flush(
      answer('genres', [
        ['Rock', 3],
        ['Jazz', 7],
      ]),
    );
    artists.flush(answer('albumartist', [['Ann', 2]]));
    await next();
    return { genres, artists };
  };

  it('S5.1.6: lists', async () => {
    const { genres, artists } = await flushBoth();
    expect(params(genres).get('limit')).toBe('100');
    expect(params(artists).get('limit')).toBe('100');
    expect(params(genres).has('prefix')).toBe(false);
    expect(shown('Genres')).toEqual([
      ['Rock', 3],
      ['Jazz', 7],
    ]);
    expect(shown('Artists')).toEqual([['Ann', 2]]);

    type('Genres', 'r');
    type('Genres', 'ro');
    await next();
    http.expectNone(isFacet('genres'));
    await wait();
    const older = http.expectOne(isFacet('genres'));
    expect(params(older).get('prefix')).toBe('ro');
    http.expectNone(isFacet('albumartist'));

    type('Genres', 'roc');
    await wait();
    const newer = http.expectOne(isFacet('genres'));
    newer.flush(answer('genres', [['Rock', 3]]));
    await next();
    older.flush(answer('genres', [['Romance', 1]]));
    await next();
    expect(shown('Genres')).toEqual([['Rock', 3]]);
    expect(shown('Artists')).toEqual([['Ann', 2]]);
  });

  it('S5.1.6: choose', async () => {
    await flushBoth();
    const router = TestBed.inject(Router);
    const press = async (title: string, value: string) => {
      Array.from(section(title).querySelectorAll('button'))
        .find((b) => b.textContent?.trim() === value)!
        .click();
      await next();
    };
    const query = () => router.parseUrl(router.url).queryParams;

    await press('Genres', 'Rock');
    expect(query()).toEqual({ genre: 'Rock' });
    await press('Artists', 'Ann');
    expect(query()).toEqual({ genre: 'Rock', artist: 'Ann' });
    await press('Genres', 'Rock');
    expect(query()).toEqual({ artist: 'Ann' });
  });

  it('S5.1.7: chosen', async () => {
    await flushBoth();
    const chosen = vi.fn();
    harness.routeDebugElement!.componentInstance.chosen.subscribe(chosen);
    const press = async () => {
      Array.from(section('Genres').querySelectorAll('button'))
        .find((b) => b.textContent?.trim() === 'Rock')!
        .click();
      await next();
    };
    await press();
    expect(chosen).toHaveBeenCalledTimes(1);
    await press();
    expect(chosen).toHaveBeenCalledTimes(1);
  });
});
