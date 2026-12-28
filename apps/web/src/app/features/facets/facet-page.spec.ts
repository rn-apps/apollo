import { provideHttpClient } from '@angular/common/http';
import {
  HttpTestingController,
  provideHttpClientTesting,
} from '@angular/common/http/testing';
import { ApplicationInitStatus } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { Invalidation } from '@rn-forge/ng/core';
import type { FacetOut } from '../../api/client';
import { provideApiClient } from '../../core/api-client';
import { provideMediaDetails } from '../../domain/details/media-details';
import { FacetPage } from './facet-page';
import { FACETS } from './facets';

const isFacet = (field: string) => (r: { method: string; url: string }) =>
  r.method === 'GET' && new RegExp(`/v1/facets/${field}(\\?|$)`).test(r.url);

const answer = (field: string, truncated = false): FacetOut => ({
  field,
  truncated,
  total: 2,
  values: [
    { value: 'Jazz', count: 7 },
    { value: 'Rock', count: 3 },
  ],
});

describe('facet page', () => {
  let http: HttpTestingController;
  let harness: RouterTestingHarness;

  beforeAll(() => {
    HTMLElement.prototype.scrollTo ??= () => undefined;
  });

  beforeEach(async () => {
    TestBed.configureTestingModule({
      providers: [
        provideRouter(
          Object.values(FACETS).map((facet) => ({
            path: `library/${facet.slug}`,
            component: FacetPage,
            data: { facet },
          })),
        ),
        provideHttpClient(),
        provideHttpClientTesting(),
        ...provideApiClient(),
        provideMediaDetails(),
      ],
    });
    await TestBed.inject(ApplicationInitStatus).donePromise;
    http = TestBed.inject(HttpTestingController);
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
  const byId = (id: string) => el().querySelector(`[data-testid=${id}]`);
  const shown = () =>
    [...el().querySelectorAll('[data-testid=facet-link]')].map((a) => [
      a.textContent?.trim(),
      Number(
        a.closest('[role=row]')?.querySelector('[data-testid=facet-count]')
          ?.textContent,
      ),
    ]);

  const mount = async (url: string) => {
    harness ??= await RouterTestingHarness.create();
    el().style.cssText = 'height: 400px; display: block';
    await harness.navigateByUrl(url, FacetPage);
    await next();
  };
  const flush = async (field: string, body = answer(field)) => {
    const req = http.expectOne(isFacet(field));
    req.flush(body);
    await next();
    return req;
  };

  beforeEach(() => (harness = undefined as unknown as RouterTestingHarness));

  it('S5.4.2: lists', async () => {
    for (const [url, field, title] of [
      ['/library/genres', 'genres', 'Genres'],
      ['/library/artists', 'albumartist', 'Artists'],
    ]) {
      await mount(url);
      expect(byId('facet-empty')).toBeNull();
      expect(h1()).toBe(title);
      const req = await flush(field);
      expect(req.request.urlWithParams).toContain(
        `/v1/facets/${field}?limit=500`,
      );
      expect(shown()).toEqual([
        ['Jazz', 7],
        ['Rock', 3],
      ]);
    }
  });

  it('S5.4.2: truncated', async () => {
    await mount('/library/genres');
    await flush('genres', answer('genres', true));
    expect(byId('facet-truncated')?.textContent?.trim()).toBe(
      'Showing the first 500 genres; filter to narrow',
    );
    await mount('/library/artists');
    await flush('albumartist');
    expect(byId('facet-truncated')).toBeNull();
  });

  it('S5.4.2: load error', async () => {
    await mount('/library/genres');
    http.expectOne(isFacet('genres')).flush(
      {
        type: '/problems/internal',
        title: 'Error',
        status: 500,
        detail: 'The index is broken',
      },
      {
        status: 500,
        statusText: 'Error',
        headers: { 'Content-Type': 'application/problem+json' },
      },
    );
    await next();
    expect(el().textContent).toContain('Could not load');
    expect(el().textContent).toContain('The index is broken');
    expect(byId('facet-empty')).toBeNull();
  });

  it('S5.1.4: other lists (facets)', async () => {
    await mount('/library/genres');
    await flush('genres');
    const input = () =>
      el().querySelector('app-facet-view input') as HTMLInputElement;
    input().value = 'Ja';
    input().dispatchEvent(new Event('input'));
    await next();

    TestBed.inject(Invalidation).invalidate('facets');
    await next();
    await flush('genres', {
      ...answer('genres'),
      values: [
        { value: 'Jazz', count: 8 },
        { value: 'Rock', count: 3 },
      ],
    });

    expect(shown()).toEqual([['Jazz', 8]]);
    expect(input().value).toBe('Ja');
  });

  it('S2.8.1: facet meta', async () => {
    for (const [url, field, word] of [
      ['/library/genres', 'genres', 'genres'],
      ['/library/artists', 'albumartist', 'artists'],
      ['/library/composers', 'composers', 'composers'],
    ]) {
      await mount(url);
      expect(byId('hero-meta')?.textContent?.trim()).toBe('');
      await flush(field, { ...answer(field, true), total: 812 });
      expect(byId('hero-meta')?.textContent?.trim()).toBe(`812 ${word}`);
    }
  });

  it('S5.4.3: page', async () => {
    const setWidth = (value: number) => {
      Object.defineProperty(window, 'innerWidth', {
        configurable: true,
        value,
      });
      window.dispatchEvent(new Event('resize'));
    };
    setWidth(1280);
    try {
      await mount('/library/genres');
      await flush('genres');
      el().querySelector<HTMLElement>('[data-testid=facet-count]')!.click();
      await settle();
      await new Promise((r) => setTimeout(r, 200));
      const req = http.expectOne((r) =>
        /\/v1\/facets\/genres\/summary(\?|$)/.test(r.url),
      );
      expect(req.request.urlWithParams).toContain('value=Jazz');
      req.flush({
        field: 'genres',
        value: 'Jazz',
        trackCount: 7,
        albumCount: 2,
        totalLength: 605,
      });
      await next();
    } finally {
      setWidth(1024);
    }
  });
});
