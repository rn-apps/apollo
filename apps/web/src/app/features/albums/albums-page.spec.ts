import { Dialog } from '@angular/cdk/dialog';
import { TestbedHarnessEnvironment } from '@angular/cdk/testing/testbed';
import { provideHttpClient } from '@angular/common/http';
import {
  HttpTestingController,
  provideHttpClientTesting,
  TestRequest,
} from '@angular/common/http/testing';
import { ApplicationInitStatus, Component, signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { provideRnfToasts } from '@rn-forge/ng-tailwind';
import { GridHarness } from '@rn-forge/ng-tailwind/testing';
import { Invalidation } from '@rn-forge/ng/core';
import type { AlbumOut } from '../../api/client';
import { provideApiClient } from '../../core/api-client';
import { provideMediaDetails } from '../../domain/details/media-details';
import { MediaEditor } from '../../domain/media-editor/media-editor';
import { EditorTarget } from '../../domain/media/media';
import { Player } from '../../domain/player/player';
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
  const openEditor = vi.fn();
  const editing = signal<EditorTarget | null>(null);
  const play = vi.fn();

  beforeAll(() => {
    HTMLElement.prototype.scrollTo ??= () => undefined;
  });

  beforeEach(async () => {
    openEditor.mockReset().mockResolvedValue(undefined);
    editing.set(null);
    play.mockReset();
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
        provideRnfToasts({ closeLabel: 'Dismiss' }),
        provideMediaDetails(),
        {
          provide: MediaEditor,
          useValue: { open: openEditor, current: editing },
        },
        { provide: Player, useValue: { play } },
      ],
    });
    await TestBed.inject(ApplicationInitStatus).donePromise;
    http = TestBed.inject(HttpTestingController);
  });

  afterEach(() => http.verify());

  const width = window.innerWidth;
  const setWidth = (value: number) => {
    Object.defineProperty(window, 'innerWidth', {
      configurable: true,
      value,
    });
    window.dispatchEvent(new Event('resize'));
  };
  afterEach(() => setWidth(width));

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

  it('S2.9.2: thousands (albums)', async () => {
    await mount();
    await answer([album('a1', { trackCount: 12338, discCount: 12338 })]);
    expect(cells(rows()[0]).slice(2)).toEqual([
      '1999',
      'Jazz',
      '12,338',
      '12,338',
    ]);
  });

  it('S2.9.2: ellipsis (albums)', async () => {
    await mount();
    await answer([album('a1')]);
    const cut = (title: string) => {
      const found = rows()[0].querySelector(`[title="${title}"]`);
      expect(found?.classList, title).toContain('truncate');
      expect(found?.textContent?.trim()).toBe(title);
    };
    for (const value of ['Artist a1', 'Album a1', 'Jazz']) cut(value);

    setWidth(390);
    await settle();
    cut('Album a1');
    cut('Artist a1 · 1999 · 11 tracks');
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
    rows()[0].click();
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

  describe('S5.3.5', () => {
    const tgt = (id: string) => ({ kind: 'album', id });
    const isAlbum = (r: { url: string }) =>
      /\/v1\/albums\/a\d(\?|$)/.test(r.url);
    const isTracks = (r: { url: string }) =>
      /\/v1\/albums\/a\d\/tracks(\?|$)/.test(r.url);
    const mountAt = async (value: number) => {
      setWidth(value);
      await mount();
      await answer([album('a1'), album('a2')]);
    };
    const url = () => TestBed.inject(Router).url;
    const cell = (row: number, column: number) =>
      rows()[row].querySelectorAll<HTMLElement>('[role=gridcell]')[column];
    const panel = () => el().querySelector('app-details-panel');
    const shown = () => panel()?.querySelector('h2')?.textContent?.trim();
    const panelButton = (text: string) =>
      [...panel()!.querySelectorAll('button')].find(
        (b) => b.textContent?.trim() === text,
      )!;
    /** Waits past the panel's delay. */
    const delay = async () => {
      await settle();
      await new Promise((r) => setTimeout(r, 200));
      await settle();
    };
    const show = async (row: number, id: string) => {
      cell(row, 2).click();
      await delay();
      http.expectOne(isAlbum).flush(album(id));
      http.expectOne(isTracks).flush({
        items: [{ id: 7, path: '/m/7.flac' }],
        nextPageToken: null,
        totalSize: 1,
      });
      await tick();
      await settle();
    };

    it('S5.3.5: click shows', async () => {
      await mountAt(1280);
      await show(0, 'a1');
      expect(shown()).toBe('Album a1');
      expect(panel()?.querySelector('img')?.getAttribute('src')).toBe(
        '/v1/tracks/7/artwork?size=512',
      );
      expect(url()).toBe('/albums');
    });

    it('S5.3.5: double-click edits', async () => {
      await mountAt(1280);
      const all = [tgt('a1'), tgt('a2')];
      const grid = await TestbedHarnessEnvironment.harnessForFixture(
        fixture,
        GridHarness,
      );
      await (await grid.getRows())[0].doubleClickCell(2);
      await delay();
      http.expectOne(isAlbum).flush(album('a1'));
      http
        .expectOne(isTracks)
        .flush({ items: [], nextPageToken: null, totalSize: 0 });
      await tick();
      await settle();
      expect(openEditor).toHaveBeenCalledExactlyOnceWith(tgt('a1'), all);

      openEditor.mockClear();
      rows()[0].dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }),
      );
      await settle();
      expect(openEditor).toHaveBeenCalledExactlyOnceWith(tgt('a1'), all);

      openEditor.mockClear();
      panelButton('Edit').click();
      await settle();
      expect(openEditor).toHaveBeenCalledExactlyOnceWith(tgt('a1'), all);
      expect(url()).toBe('/albums');
    });

    it('S5.3.5: opens', async () => {
      await mountAt(1280);
      await show(1, 'a2');
      const link = cell(0, 1).querySelector('a')!;
      expect(link.getAttribute('href')).toBe('/albums/a1');
      expect(link.classList).toContain('hover:underline');
      expect(link.classList).toContain('focus-visible:underline');

      const router = TestBed.inject(Router);
      const navigate = vi
        .spyOn(router, 'navigateByUrl')
        .mockResolvedValue(true);
      link.click();
      await delay();
      expect(navigate).toHaveBeenCalledTimes(1);
      expect(String(navigate.mock.calls[0][0])).toBe('/albums/a1');
      // The panel neither asks for the clicked album nor changes.
      http.expectNone(isAlbum);
      expect(shown()).toBe('Album a2');

      navigate.mockRestore();
      panelButton('Open').click();
      await settle();
      expect(url()).toBe('/albums/a2');
    });

    it('S4.9.3: albums', async () => {
      await mountAt(1280);
      editing.set({ kind: 'album', id: 'a2' });
      await delay();
      expect(rows()[1].classList).toContain('rnf-grid-row-focused');
      expect(rows()[0].classList).not.toContain('rnf-grid-row-focused');
      http.expectOne(isAlbum).flush(album('a2'));
      http
        .expectOne(isTracks)
        .flush({ items: [], nextPageToken: null, totalSize: 0 });
      await tick();
      await settle();
    });

    it('S5.3.5: narrow', async () => {
      await mountAt(1100);
      expect(panel()).toBeNull();
      const navigate = vi.spyOn(TestBed.inject(Router), 'navigateByUrl');
      cell(0, 2).click();
      await settle();
      expect(navigate).toHaveBeenCalledTimes(1);
      expect(url()).toBe('/albums/a1');
      expect(openEditor).not.toHaveBeenCalled();
    });

    it('S5.3.5: play', async () => {
      await mountAt(1280);
      await show(0, 'a1');
      panelButton('Play').click();
      await tick();
      const req = http.expectOne(isTracks);
      expect(param(req, 'sort')).toBe('disc+ track+');
      expect(param(req, 'pageSize')).toBe('500');
      req.flush({
        items: [
          { id: 2, path: '/m/2.flac' },
          { id: 1, path: '/m/1.flac' },
        ],
        nextPageToken: null,
        totalSize: 2,
      });
      await tick();
      await settle();
      expect(play).toHaveBeenCalledTimes(1);
      expect(
        play.mock.calls[0][0].map((item: { key: string }) => item.key),
      ).toEqual(['track:2', 'track:1']);
    });
  });

  describe('S5.3.6', () => {
    const mountAt = async (value: number) => {
      setWidth(value);
      await mount();
      await answer([album('a1')]);
    };
    const headers = () =>
      [...el().querySelectorAll('[role=columnheader]')].map((h) =>
        h.textContent?.trim(),
      );
    const handles = () => el().querySelectorAll('[role=separator]');
    const albumCell = (column: number) =>
      rows()[0].querySelectorAll<HTMLElement>('[role=gridcell]')[column];
    const line = () =>
      el().querySelector<HTMLElement>('[data-testid=album-line]');

    it('S5.3.6: one column', async () => {
      await mountAt(390);
      expect(headers()).toEqual(['Album']);
      expect(handles()).toHaveLength(0);

      setWidth(820);
      await settle();
      expect(headers()).toEqual([
        'Album artist',
        'Album',
        'Year',
        'Genre',
        'Tracks',
        'Discs',
      ]);
      expect(handles().length).toBeGreaterThan(0);
    });

    it('S5.3.6: stacked row', async () => {
      await mountAt(390);
      expect(line()?.textContent?.trim()).toBe('Artist a1 · 1999 · 11 tracks');
      const link = albumCell(0).querySelector('a')!;
      expect(link.textContent?.trim()).toBe('Album a1');
      expect(link.classList).toContain('truncate');
      expect(line()?.classList).toContain('truncate');
      expect(albumCell(0).contains(line())).toBe(true);
      expect(albumCell(0).textContent).not.toContain('Jazz');

      setWidth(820);
      await settle();
      expect(line()).toBeNull();
    });

    it('S5.3.6: tap', async () => {
      await mountAt(390);
      expect(line()).not.toBeNull();
      line()!.click();
      await settle();
      expect(TestBed.inject(Router).url).toBe('/albums/a1');
    });

    it('S5.3.6: sort', async () => {
      await mountAt(390);
      const form = () => el().querySelector<HTMLElement>('form[role=search]')!;
      const buttons = () => [...form().querySelectorAll('button')];
      const sortButton = () =>
        buttons().find((b) => b.textContent?.trim() === 'Sort');
      const choose = async (label: string) => {
        sortButton()!.click();
        await settle();
        [
          ...document.body.querySelectorAll<HTMLButtonElement>(
            'rnf-menu [role=menuitemradio]',
          ),
        ]
          .find((i) => i.textContent?.trim() === label)!
          .click();
        await settle();
      };
      const url = () => decodeURIComponent(TestBed.inject(Router).url);
      expect(buttons().map((b) => b.textContent?.trim())).toEqual([
        'Filters',
        'Search',
        'Sort',
      ]);

      await choose('Newest first');
      expect(param(await answer([album('a1')]), 'sort')).toBe('year-');
      expect(url()).toContain('sort=year-');

      await choose('Default order');
      expect(param(await answer([album('a1')]), 'sort')).toBeNull();
      expect(url()).not.toContain('sort=');

      setWidth(820);
      await settle();
      expect(sortButton()).toBeUndefined();
    });
  });

  describe('S5.3.7', () => {
    afterEach(() => TestBed.inject(Dialog).closeAll());

    const form = () =>
      el().querySelector<HTMLFormElement>('form[role=search]')!;
    const filtersButton = () =>
      Array.from(form().querySelectorAll('button')).find((b) =>
        b.textContent?.trim().startsWith('Filters'),
      );
    const dialog = () =>
      document.body.querySelector<HTMLElement>('[role=dialog]');
    const labels = () =>
      Array.from(dialog()!.querySelectorAll('.rnf-field-label')).map((l) =>
        l.textContent?.trim(),
      );
    const input = (label: string) => {
      const field = Array.from(dialog()!.querySelectorAll('rnf-field')).find(
        (f) =>
          f.querySelector('.rnf-field-label')?.textContent?.trim() === label,
      )!;
      return field.querySelector('input')!;
    };
    const q = () =>
      TestBed.inject(Router).parseUrl(TestBed.inject(Router).url).queryParams[
        'q'
      ] as string | undefined;

    async function open() {
      filtersButton()!.click();
      await settle();
    }
    async function type(label: string, value: string) {
      const field = input(label);
      field.value = value;
      field.dispatchEvent(new Event('input'));
      await settle();
    }
    async function press(text: 'Apply' | 'Cancel' | 'Clear filters') {
      Array.from(dialog()!.querySelectorAll('button'))
        .find((b) => b.textContent?.trim() === text)!
        .click();
      await settle();
    }

    it('S5.3.7: filters', async () => {
      await mount();
      await answer([album('a1')]);
      await open();
      expect(dialog()!.getAttribute('aria-label')).toBe('Filters');
      expect(labels()).toEqual([
        'Title',
        'Artist',
        'Album',
        'Album artist',
        'Genre',
        'Year',
      ]);
      await type('Genre', 'Jazz');
      await press('Apply');
      expect(param(await answer([album('a1')]), 'q')).toBe("genres:'Jazz'");
      expect(q()).toBe("genres:'Jazz'");
      const chips = el().querySelector<HTMLElement>(
        '[data-testid=workspace-chips]',
      )!;
      expect(chips.textContent).toContain('Genre contains Jazz');

      chips
        .querySelector<HTMLElement>(
          '[aria-label="Remove Genre contains Jazz"]',
        )!
        .click();
      await settle();
      expect(param(await answer([album('a1')]), 'q')).toBeNull();
      expect(q()).toBeUndefined();

      setWidth(390);
      await settle();
      await open();
      const modal = document.body.querySelector('rnf-modal');
      expect(modal).not.toBeNull();
      expect(dialog()!.contains(modal)).toBe(true);
    });

    it('S4.2.15: suggestions', async () => {
      await mount();
      await answer([album('a1')]);
      await open();
      const genre = input('Genre');
      genre.dispatchEvent(new Event('focusin', { bubbles: true }));
      genre.value = 'ro';
      genre.dispatchEvent(new Event('input', { bubbles: true }));
      await settle();
      await new Promise((r) => setTimeout(r, 250));
      http
        .expectOne((r) => r.url.startsWith('/v1/facets/genres'))
        .flush({
          field: 'genres',
          values: [{ value: 'Rock', count: 1 }],
          truncated: false,
        });
      await tick();
      await settle();
      expect(
        [...document.body.querySelectorAll('[role=option]')].map((o) =>
          o.textContent?.trim(),
        ),
      ).toEqual(['Rock']);
    });

    it('S5.3.7: one search box', async () => {
      await mount();
      await answer([album('a1')]);
      const forms = el().querySelectorAll('form[role=search]');
      expect(forms).toHaveLength(1);
      expect(forms[0].closest('app-search-box')).not.toBeNull();
    });

    it('S5.3.7: bad query', async () => {
      await mount();
      (await listRequest()).flush(
        {
          type: '/problems/invalid-query',
          title: 'Invalid query',
          status: 422,
          detail: 'That filter is not valid',
        },
        {
          status: 422,
          statusText: 'Unprocessable Entity',
          headers: { 'Content-Type': 'application/problem+json' },
        },
      );
      await settle();
      await tick();
      await settle();
      expect(
        el()
          .querySelector('app-search-box rnf-field p.rnf-field-error')
          ?.textContent?.trim(),
      ).toBe('That filter is not valid');
      expect(el().querySelector('[data-testid=albums-error]')).toBeNull();

      await TestBed.inject(Router).navigateByUrl('/albums?q=a , b');
      await settle();
      await answer([album('a1')]);
      expect(filtersButton()!.getAttribute('aria-disabled')).toBe('true');
    });
  });
});
