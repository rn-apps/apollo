import { TestbedHarnessEnvironment } from '@angular/cdk/testing/testbed';
import { provideHttpClient } from '@angular/common/http';
import {
  HttpTestingController,
  provideHttpClientTesting,
  TestRequest,
} from '@angular/common/http/testing';
import { ApplicationInitStatus, signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import {
  provideCommandRegistry,
  provideRnForgeCoreConfig,
  RNF_EVENT_SOURCE_FACTORY,
} from '@rn-forge/ng/core';
import { provideRnfToasts, RnfToasts } from '@rn-forge/ng-tailwind';
import { GridHarness } from '@rn-forge/ng-tailwind/testing';
import type { TrackOut } from '../../api/client';
import { provideApiClient } from '../../core/api-client';
import type { StatusFrame } from '../../core/live/frames';
import { LiveState } from '../../core/live/live-state';
import { Player } from '../../domain/player/player';
import { NAV_ITEMS } from '../../shell/navigation';
import { SongsPage } from './songs-page';
import { trackEditorProviders } from '../../domain/media-editor/track-editor-providers';
import { toRow } from '../../domain/workspace/track-row';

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

const live = {
  status: signal<StatusFrame | null>({
    worker: { state: 'running', held: 0 },
    capabilities: { library_mutation: { available: true, reason: null } },
  }),
  lastFrames: signal(new Map()),
  jobs: signal(new Map()),
};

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
            providers: trackEditorProviders(),
          },
          { path: 'jobs', component: SongsPage },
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
    expect(cells[0]).toContain('Ann');
    expect(cells[1]).toContain('First');
    const headers = await grid.getHeaders();
    expect(headers[0]).toContain('Title');
    expect(headers[1]).toContain('Album');
    expect(headers[2]).toContain('Year');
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

  it('S6.1.3: preview and apply', async () => {
    const { harness } = await open('/library?item=track:1', {
      items: [t1],
      nextPageToken: null,
      totalSize: 1,
    });
    await answerEditor(harness, 1, t1 as Record<string, unknown>, [
      desc('title', 'text', 'Title', 1),
    ]);
    const next = async () => {
      await settle(harness.fixture);
      await new Promise((r) => setTimeout(r));
      await settle(harness.fixture);
    };
    const buttonIn = (root: string, label: string) =>
      Array.from(
        document.body.querySelectorAll<HTMLButtonElement>(`${root} button`),
      ).find((b) => b.textContent?.trim() === label) as HTMLButtonElement;
    const title = () =>
      document.body.querySelector<HTMLInputElement>(
        'app-media-tags-form input',
      ) as HTMLInputElement;
    const patch = () =>
      http.expectOne(
        (r) => r.method === 'PATCH' && r.url.endsWith('/v1/tracks/1'),
      );

    title().value = 'Uno';
    title().dispatchEvent(new Event('input'));
    await next();
    buttonIn('app-media-editor-panel', 'Save').click();
    await next();
    const dry = patch();
    expect(dry.request.body).toEqual({
      changes: { title: 'Uno' },
      dryRun: true,
    });
    dry.flush({
      affected: 1,
      truncated: false,
      planToken: 'tok',
      refusals: [],
      items: [
        {
          id: 1,
          path: '/m/1.flac',
          before: { title: 'One' },
          after: { title: 'Uno' },
          relocation: { from: '/m/1.flac', to: '/m/Uno.flac' },
        },
      ],
    });
    await next();
    const rows = Array.from(
      document.body.querySelectorAll('app-dry-run-dialog tbody tr'),
    ).map((r) =>
      Array.from(r.querySelectorAll('td')).map((c) => c.textContent?.trim()),
    );
    expect(rows).toEqual([
      ['Track 1', 'title', 'One', 'Uno'],
      ['Track 1', 'File', '/m/1.flac', '/m/Uno.flac'],
    ]);
    buttonIn('app-dry-run-dialog', 'Apply').click();
    await next();
    const apply = patch();
    expect(apply.request.body).toEqual({
      changes: { title: 'Uno' },
      dryRun: false,
      planToken: 'tok',
    });
    apply.flush({ batchId: 'b1', track: { ...t1, title: 'Uno' } });
    await next();
    http.expectOne(isList).flush({
      items: [{ ...t1, title: 'Uno' }, t2, t3],
      nextPageToken: null,
      totalSize: 3,
    });
    http
      .expectOne((r) => r.method === 'GET' && r.url.endsWith('/v1/tracks/1'))
      .flush({ ...t1, title: 'Uno' });
    await next();
    expect(panelH2()).toBe('Uno');
    expect(title().value).toBe('Uno');
  });
  it('S6.2.3: edit from Songs', async () => {
    const { harness } = await open('/library', {
      items: [t1, t2, t3],
      nextPageToken: null,
      totalSize: 3,
    });
    const next = async () => {
      await settle(harness.fixture);
      await new Promise((r) => setTimeout(r));
      await settle(harness.fixture);
    };
    const grid = await TestbedHarnessEnvironment.harnessForFixture(
      harness.fixture,
      GridHarness,
    );
    const rows = await grid.getRows();
    await rows[0].toggleCheckbox();
    await rows[2].click({ shift: true });
    await next();
    const button = (label: string) =>
      Array.from(document.body.querySelectorAll('button')).find(
        (b) => b.textContent?.trim() === label,
      ) as HTMLButtonElement;
    const edit = () =>
      Array.from(
        (
          harness.fixture.nativeElement as HTMLElement
        ).querySelectorAll<HTMLButtonElement>('rnf-toolbar button'),
      ).find((b) => b.textContent?.trim() === 'Edit 3') as HTMLButtonElement;
    expect(edit().getAttribute('aria-disabled')).not.toBe('true');
    edit().click();
    await next();

    const common = http.expectOne((r) =>
      r.url.endsWith('/v1/tracks/common-tags'),
    );
    expect(common.request.body).toEqual({ ids: [1, 2, 3] });
    http
      .expectOne((r) => r.url.includes('/v1/fields'))
      .flush({ items: [desc('genres', 'list', 'Genres', 1)] });
    common.flush({ scopeCount: 3, fields: {}, missing: {} });
    await next();
    expect(panelH2()).toBe('Edit 3 items');

    const chips = document.body.querySelector<HTMLInputElement>(
      'app-bulk-edit-panel rnf-chips-input input',
    ) as HTMLInputElement;
    chips.value = 'Rock';
    chips.dispatchEvent(new Event('input'));
    chips.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }));
    await next();
    button('Save').click();
    await next();
    const bulk = () =>
      http.expectOne((r) => r.url.endsWith('/v1/tracks/bulk-edit'));
    const operations = [{ op: 'set', field: 'genres', value: ['Rock'] }];
    const dry = bulk();
    expect(dry.request.body).toEqual({
      ids: [1, 2, 3],
      operations,
      dryRun: true,
    });
    dry.flush({
      affected: 3,
      truncated: false,
      planToken: 'tok',
      refusals: [],
      items: [1, 2, 3].map((id) => ({
        id,
        path: `/m/${id}.flac`,
        before: { genres: [] },
        after: { genres: ['Rock'] },
        relocation: null,
      })),
    });
    await next();
    expect(document.body.textContent).toContain('3 tracks will change');
    button('Apply').click();
    await next();
    const apply = bulk();
    expect(apply.request.body).toEqual({
      ids: [1, 2, 3],
      operations,
      dryRun: false,
      planToken: 'tok',
    });
    apply.flush({ jobId: 'j1' }, { status: 202, statusText: 'Accepted' });
    await next();
    expect(document.body.querySelector('app-job-dialog')).toBeTruthy();
    expect(document.body.querySelector('app-job-progress')).toBeTruthy();
  });

  it('S7.7.2: lists ask for nothing', async () => {
    const { harness } = await open('/library', {
      items: [t1, t2, t3],
      nextPageToken: null,
      totalSize: 3,
    });
    const grid = await TestbedHarnessEnvironment.harnessForFixture(
      harness.fixture,
      GridHarness,
    );
    expect(await grid.getRows()).toHaveLength(3);
    const el = harness.fixture.nativeElement as HTMLElement;
    expect(el.querySelector('img')).toBeNull();
    expect(el.querySelector('app-artwork')).toBeNull();
  });

  it('S5.6.3: play selection', async () => {
    const play = vi
      .spyOn(TestBed.inject(Player), 'play')
      .mockImplementation(() => undefined);
    const { harness } = await open('/library', {
      items: [t1, t2, t3],
      nextPageToken: null,
      totalSize: 3,
    });
    const grid = await TestbedHarnessEnvironment.harnessForFixture(
      harness.fixture,
      GridHarness,
    );
    const rows = await grid.getRows();
    await rows[2].toggleCheckbox();
    await rows[0].toggleCheckbox();
    await rows[1].toggleCheckbox();
    await settle(harness.fixture);
    Array.from(
      (
        harness.fixture.nativeElement as HTMLElement
      ).querySelectorAll<HTMLButtonElement>('rnf-toolbar button'),
    )
      .find((b) => b.textContent?.trim() === 'Play 3')
      ?.click();
    await settle(harness.fixture);
    expect(play).toHaveBeenCalledTimes(1);
    expect(play).toHaveBeenCalledWith(
      [t1, t2, t3].map((t) => ({
        key: `track:${t.id}`,
        title: t.title,
        artist: t.artist,
        src: `/v1/tracks/${t.id}/audio`,
        artworkSrc: `/v1/tracks/${t.id}/artwork`,
      })),
    );
  });

  it('S4.2.10: play selection', async () => {
    const play = vi
      .spyOn(TestBed.inject(Player), 'play')
      .mockImplementation(() => undefined);
    const { harness } = await open('/library', {
      items: [t1, t2],
      nextPageToken: null,
      totalSize: 2,
    });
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
      const { harness } = await open('/library', {
        items: [t1, t2],
        nextPageToken: null,
        totalSize: 2,
      });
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

  it('S2.8.1: songs meta', async () => {
    const { harness } = await open('/library', empty);
    const el = harness.fixture.nativeElement as HTMLElement;
    expect(
      el.querySelector('[data-testid=hero-meta]')?.textContent?.trim(),
    ).toBe('Every indexed track');
  });

  describe('quick filters', () => {
    let width: number;
    const setWidth = (value: number) => {
      Object.defineProperty(window, 'innerWidth', {
        configurable: true,
        value,
      });
      window.dispatchEvent(new Event('resize'));
    };
    beforeEach(() => {
      width = window.innerWidth;
    });
    afterEach(() => setWidth(width));

    const isFacet = (r: { url: string }) => /\/v1\/facets\//.test(r.url);
    const next = async (harness: RouterTestingHarness) => {
      await settle(harness.fixture);
      await new Promise((r) => setTimeout(r));
      await settle(harness.fixture);
    };
    const answerFacets = async (harness: RouterTestingHarness) => {
      await next(harness);
      const reqs = http.match(isFacet);
      for (const req of reqs) {
        req.flush({ field: 'genres', truncated: false, total: 0, values: [] });
      }
      await next(harness);
      return reqs.length;
    };
    const root = (harness: RouterTestingHarness) =>
      harness.fixture.nativeElement as HTMLElement;
    const params = (req: TestRequest) =>
      new URL(req.request.urlWithParams, 'http://x').searchParams;
    const chips = (harness: RouterTestingHarness) =>
      Array.from(root(harness).querySelectorAll('rnf-selection-chip')).map(
        (c) => c.textContent?.trim(),
      );

    it('S5.1.6: url state', async () => {
      const writeText = vi.fn().mockResolvedValue(undefined);
      Object.defineProperty(navigator, 'clipboard', {
        value: { writeText },
        configurable: true,
      });
      const { harness, req } = await open(
        '/library?genre=Rock&artist=X&q=love',
        empty,
      );
      expect(params(req).get('genre')).toBe('Rock');
      expect(params(req).get('artist')).toBe('X');
      expect(params(req).get('q')).toBe('love');
      const none = root(harness).querySelector('[data-testid=workspace-empty]');
      expect(none?.textContent?.trim()).toBe('No tracks match');
      expect(
        root(harness).querySelector('[data-testid=workspace-empty-link]'),
      ).toBeNull();

      Array.from(root(harness).querySelectorAll('button'))
        .find((b) => b.textContent?.trim() === 'Copy link')!
        .click();
      await next(harness);
      const copied = new URL(writeText.mock.calls[0][0]).searchParams;
      expect(copied.get('genre')).toBe('Rock');
      expect(copied.get('artist')).toBe('X');
      expect(copied.get('q')).toBe('love');
    });

    it('S5.1.6: visible when set', async () => {
      setWidth(1024);
      const { harness } = await open(
        '/library?genre=Rock&artist=X&q=love',
        empty,
      );
      const both = [
        expect.stringContaining('Genre: Rock'),
        expect.stringContaining('Artist: X'),
      ];
      expect(chips(harness)).toEqual(both);

      setWidth(1440);
      expect(await answerFacets(harness)).toBe(2);
      expect(chips(harness)).toEqual(both);
      expect(
        root(harness).querySelector('[aria-label="Remove artist X"]'),
      ).not.toBeNull();

      root(harness)
        .querySelector<HTMLElement>('[aria-label="Remove genre Rock"]')!
        .click();
      await next(harness);
      const req = http.expectOne(isList);
      expect(params(req).has('genre')).toBe(false);
      expect(params(req).get('artist')).toBe('X');
      expect(params(req).get('q')).toBe('love');
      req.flush(empty);
      await next(harness);
      expect(TestBed.inject(Router).url).not.toContain('genre=');
      expect(chips(harness)).toEqual([both[1]]);
    });

    it('S5.1.6: wide only', async () => {
      setWidth(1440);
      const { harness } = await open('/library', empty);
      expect(await answerFacets(harness)).toBe(2);
      const column = root(harness).querySelector('app-quick-filters')!;
      expect(column).not.toBeNull();
      expect(
        column.compareDocumentPosition(
          root(harness).querySelector('app-workspace')!,
        ) & Node.DOCUMENT_POSITION_FOLLOWING,
      ).toBeTruthy();

      setWidth(1439);
      await next(harness);
      expect(root(harness).querySelector('app-quick-filters')).toBeNull();
      http.expectNone(isFacet);
    });

    const sheet = () =>
      document.body.querySelector<HTMLElement>('[role=dialog]');
    const sheetName = () =>
      document.getElementById(sheet()!.getAttribute('aria-labelledby')!)
        ?.textContent;
    const sheetButton = (harness: RouterTestingHarness) =>
      Array.from(root(harness).querySelectorAll('button')).find((b) =>
        b.textContent?.trim().startsWith('Genres & artists'),
      );
    const press = async (harness: RouterTestingHarness) => {
      sheetButton(harness)!.focus();
      sheetButton(harness)!.click();
      await next(harness);
      for (const req of http.match(isFacet)) {
        const values = req.request.url.includes('genres')
          ? [{ value: 'Rock', count: 1 }]
          : [];
        req.flush({ field: 'genres', truncated: false, total: 1, values });
      }
      await next(harness);
    };
    const choose = async (harness: RouterTestingHarness) => {
      Array.from(sheet()!.querySelectorAll('button'))
        .find((b) => b.textContent?.trim() === 'Rock')!
        .click();
      await next(harness);
      const req = http.expectOne(isList);
      req.flush(empty);
      await next(harness);
      return params(req);
    };
    const escape = async (harness: RouterTestingHarness) => {
      sheet()!.dispatchEvent(
        new KeyboardEvent('keydown', {
          key: 'Escape',
          keyCode: 27,
          bubbles: true,
        }),
      );
      await next(harness);
    };

    it('S5.1.7: button', async () => {
      setWidth(1439);
      const { harness } = await open('/library', {
        items: [t1, t2],
        nextPageToken: null,
        totalSize: 2,
      });
      const bar = () =>
        root(harness).querySelector('[data-testid=workspace-bar-start]')!;
      expect(root(harness).querySelector('app-quick-filters')).toBeNull();
      const button = sheetButton(harness)!;
      expect(button.textContent?.trim()).toBe('Genres & artists');
      expect(button.getAttribute('aria-haspopup')).toBe('dialog');
      expect(bar().firstElementChild).toBe(button);

      const grid = await TestbedHarnessEnvironment.harnessForFixture(
        harness.fixture,
        GridHarness,
      );
      await (await grid.getRows())[0].toggleCheckbox();
      await next(harness);
      expect(root(harness).querySelector('rnf-toolbar')).not.toBeNull();
      expect(bar().firstElementChild).toBe(button);

      await TestBed.inject(Router).navigateByUrl(
        '/library?genre=Rock&artist=X',
      );
      await next(harness);
      http.expectOne(isList).flush(empty);
      await next(harness);
      expect(sheetButton(harness)!.textContent?.trim()).toBe(
        'Genres & artists (2)',
      );

      setWidth(1440);
      expect(await answerFacets(harness)).toBe(2);
      expect(sheetButton(harness)).toBeUndefined();
    });

    it('S5.1.7: opens over', async () => {
      setWidth(1000);
      const { harness } = await open('/library', empty);
      expect(sheet()).toBeNull();
      await press(harness);
      expect(sheetName()?.trim()).toBe('Genres & artists');
      expect(
        Array.from(sheet()!.querySelectorAll('section h2')).map((h) =>
          h.textContent?.trim(),
        ),
      ).toEqual(['Genres', 'Artists']);
      expect(root(harness).querySelector('app-workspace')).not.toBeNull();
      expect(sheet()!.querySelector('rnf-modal')!.classList).toContain(
        '[--rnf-drawer-width:320px]',
      );
      await escape(harness);

      setWidth(390);
      await next(harness);
      await press(harness);
      expect(sheet()!.querySelector('rnf-modal')!.classList).toContain(
        '[--rnf-drawer-width:100vw]',
      );
      await escape(harness);
    });

    it('S5.1.7: choose and close', async () => {
      setWidth(390);
      const { harness } = await open('/library', empty);
      await press(harness);
      expect((await choose(harness)).get('genre')).toBe('Rock');
      expect(TestBed.inject(Router).url).toBe('/library?genre=Rock');
      expect(sheet()).toBeNull();
      expect(chips(harness)).toEqual([expect.stringContaining('Genre: Rock')]);

      await press(harness);
      expect((await choose(harness)).has('genre')).toBe(false);
      expect(TestBed.inject(Router).url).toBe('/library');
      expect(sheet()).not.toBeNull();
      await escape(harness);

      setWidth(1000);
      await next(harness);
      await press(harness);
      expect((await choose(harness)).get('genre')).toBe('Rock');
      expect(sheet()).not.toBeNull();
      await escape(harness);
      expect(sheet()).toBeNull();
      expect(document.activeElement).toBe(sheetButton(harness));
    });

    it('S5.1.7: widened', async () => {
      setWidth(1000);
      const { harness } = await open('/library', empty);
      await press(harness);
      expect(sheet()).not.toBeNull();

      setWidth(1440);
      expect(await answerFacets(harness)).toBe(2);
      expect(sheet()).toBeNull();
      expect(root(harness).querySelector('app-quick-filters')).not.toBeNull();
    });
  });

  const scanButtons = (harness: RouterTestingHarness) =>
    Array.from(
      (
        harness.fixture.nativeElement as HTMLElement
      ).querySelectorAll<HTMLButtonElement>('app-page-hero button'),
    ).filter((b) => b.textContent?.trim() === 'Scan library');

  it('S2.8.2: scan from songs', async () => {
    const { harness } = await open('/library', empty);
    const buttons = scanButtons(harness);
    expect(buttons).toHaveLength(1);
    expect(buttons[0].disabled).toBe(false);
    expect(
      (harness.fixture.nativeElement as HTMLElement).querySelectorAll(
        '[data-variant=primary]',
      ),
    ).toHaveLength(1);
  });

  it('S2.8.2: feedback', async () => {
    const { harness } = await open('/library', empty);
    const navigate = vi
      .spyOn(TestBed.inject(Router), 'navigate')
      .mockResolvedValue(true);
    expect(scanButtons(harness)).toHaveLength(1);
    scanButtons(harness)[0].click();
    await settle(harness.fixture);
    await new Promise((r) => setTimeout(r));
    http
      .expectOne((r) => r.method === 'POST' && r.url.endsWith('/v1/jobs'))
      .flush({ jobId: 'j9' }, { status: 202, statusText: 'Accepted' });
    await settle(harness.fixture);

    const toasts = TestBed.inject(RnfToasts).toasts();
    expect(toasts).toHaveLength(1);
    const { message, tone, action } = toasts[0].options;
    expect(message).toBe('Scan started');
    expect(tone).toBe('success');
    expect(action?.label).toBe('View job');
    action?.run();
    expect(navigate).toHaveBeenCalledWith(['/jobs', 'j9']);
  });
});

describe('songs page, live', () => {
  const listeners = new Map<string, ((event: Event) => void)[]>();
  const eventSource = () => ({
    readyState: 0,
    addEventListener: (name: string, fn: (event: Event) => void) =>
      listeners.set(name, [...(listeners.get(name) ?? []), fn]),
    close: () => undefined,
  });
  const emit = (name: string, data: unknown) => {
    for (const fn of listeners.get(name) ?? []) {
      fn(new MessageEvent(name, { data: JSON.stringify(data) }));
    }
  };

  beforeEach(async () => {
    localStorage.clear();
    listeners.clear();
    TestBed.configureTestingModule({
      providers: [
        provideRouter([
          {
            path: 'library',
            component: SongsPage,
            providers: trackEditorProviders(),
          },
        ]),
        provideHttpClient(),
        provideHttpClientTesting(),
        ...provideApiClient(),
        provideCommandRegistry({}),
        provideRnfToasts({ closeLabel: 'Dismiss' }),
        provideRnForgeCoreConfig({ appName: 'apollo' }),
        { provide: RNF_EVENT_SOURCE_FACTORY, useValue: eventSource },
      ],
    });
    await TestBed.inject(ApplicationInitStatus).donePromise;
  });

  it('S5.1.4: job refresh', async () => {
    const http = TestBed.inject(HttpTestingController);
    const harness = await RouterTestingHarness.create();
    (harness.fixture.nativeElement as HTMLElement).style.cssText =
      'height: 400px; display: block';
    const next = async () => {
      for (let i = 0; i < 4; i++) {
        harness.fixture.detectChanges();
        await harness.fixture.whenStable();
      }
      await new Promise((r) => setTimeout(r));
    };
    const answer = (items: TrackOut[]) =>
      http
        .expectOne(isList)
        .flush({ items, nextPageToken: null, totalSize: items.length });
    TestBed.inject(LiveState);
    await harness.navigateByUrl('/library', SongsPage);
    await next();
    answer([t1]);
    await next();

    emit('job', { id: 'j1', type: 'scan', state: 'succeeded' });
    await next();
    answer([t1, t2]);
    await next();

    expect(harness.fixture.nativeElement.textContent).toContain('Two');
    http.verify();
  });
});
