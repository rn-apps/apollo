import { Dialog } from '@angular/cdk/dialog';
import { TestbedHarnessEnvironment } from '@angular/cdk/testing/testbed';
import { provideHttpClient } from '@angular/common/http';
import {
  HttpTestingController,
  provideHttpClientTesting,
} from '@angular/common/http/testing';
import { ApplicationInitStatus, Component, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import {
  provideCommandRegistry,
  provideRnForgeCoreConfig,
} from '@rn-forge/ng/core';
import { provideRnfToasts, RnfToasts } from '@rn-forge/ng-tailwind';
import { GridHarness } from '@rn-forge/ng-tailwind/testing';
import type { PlaylistOut } from '../../api/client';
import { provideApiClient } from '../../core/api-client';
import type { StatusFrame } from '../../core/live/frames';
import { LiveState } from '../../core/live/live-state';
import { ApiUndoAdapter } from '../../domain/dry-run/api-undo-adapter';
import { UNDO_ADAPTER } from '../../domain/dry-run/dry-run-flow';
import { trackEditorProviders } from '../../domain/media-editor/track-editor-providers';
import { BUILT_SECTIONS } from '../../shell/navigation';
import { PlaylistsPage } from './playlists-page';

@Component({ template: '' })
class Blank {}

const playlist = (
  id: string,
  name: string,
  extra: Partial<PlaylistOut> = {},
): PlaylistOut => ({
  id,
  name,
  kind: 'static',
  trackCount: 2,
  query: null,
  description: null,
  exportPath: null,
  fromApple: false,
  appleImportedAt: null,
  createdAt: '2026-01-01T00:00:00Z',
  updatedAt: '2026-01-01T00:00:00Z',
  ...extra,
});

const p1 = playlist('p1', 'Late night');
const p2 = playlist('p2', 'Loved', {
  kind: 'smart',
  query: 'loved:true',
  trackCount: 1234,
});

const live = {
  status: signal<StatusFrame | null>({
    worker: { state: 'running', held: 0 },
    capabilities: { library_mutation: { available: true, reason: null } },
  }),
  lastFrames: signal(new Map()),
};

const plan = (name: string, before: object, after: object) => ({
  affected: 1,
  truncated: false,
  planToken: 'tok',
  refusals: [],
  items: [{ id: 0, path: `Playlist: ${name}`, before, after }],
});

const isList = (r: { method: string; url: string }) =>
  r.method === 'GET' && /\/v1\/playlists(\?|$)/.test(r.url);
const isOne = (r: { method: string; url: string }) =>
  r.method === 'GET' && /\/v1\/playlists\/p1$/.test(r.url);

describe('playlists page', () => {
  let http: HttpTestingController;
  let harness: RouterTestingHarness;

  beforeAll(() => {
    HTMLElement.prototype.scrollTo ??= () => undefined;
  });

  const setWidth = (value: number) => {
    Object.defineProperty(window, 'innerWidth', { configurable: true, value });
    window.dispatchEvent(new Event('resize'));
  };

  beforeEach(async () => {
    setWidth(1280);
    localStorage.clear();
    TestBed.configureTestingModule({
      providers: [
        provideRouter([
          {
            path: 'playlists',
            component: PlaylistsPage,
            providers: trackEditorProviders(),
          },
          { path: 'playlists/:id', component: Blank },
        ]),
        provideHttpClient(),
        provideHttpClientTesting(),
        ...provideApiClient(),
        provideCommandRegistry({}),
        provideRnfToasts({ closeLabel: 'Dismiss' }),
        provideRnForgeCoreConfig({ appName: 'apollo' }),
        { provide: LiveState, useValue: live },
        { provide: UNDO_ADAPTER, useClass: ApiUndoAdapter },
      ],
    });
    await TestBed.inject(ApplicationInitStatus).donePromise;
    http = TestBed.inject(HttpTestingController);
    harness = await RouterTestingHarness.create();
    el().style.cssText = 'height: 400px; display: block';
  });

  afterEach(() => {
    TestBed.inject(Dialog).closeAll();
    // Spec files share one window, so restore it before anything can throw.
    setWidth(1024);
    http.verify();
  });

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
  /** Past the details panel's load delay. */
  const delayed = async () => {
    await settle();
    await new Promise((r) => setTimeout(r, 200));
    await next();
  };
  const el = () => harness.fixture.nativeElement as HTMLElement;
  const rows = () => [
    ...el().querySelectorAll<HTMLElement>('[role=row][data-row-index]'),
  ];
  const body = <T extends Element = HTMLElement>(selector: string) =>
    document.body.querySelector<T & HTMLElement>(selector)!;
  const button = (scope: string, label: string) =>
    [...body(scope).querySelectorAll('button')].find(
      (b) => b.textContent?.trim() === label,
    )!;
  const type = async (input: HTMLInputElement, value: string) => {
    input.value = value;
    input.dispatchEvent(new Event('input'));
    await next();
  };

  const answerList = async (items: PlaylistOut[]) => {
    http
      .expectOne(isList)
      .flush({ items, nextPageToken: null, totalSize: items.length });
    await next();
  };
  const answerOne = async (detail: PlaylistOut = p1) => {
    for (const req of http.match(isOne)) req.flush({ ...detail, ids: [1, 2] });
    await next();
  };
  const visit = async () => {
    await harness.navigateByUrl('/playlists');
    await next();
    await answerList([p1, p2]);
  };
  const grid = () =>
    TestbedHarnessEnvironment.harnessForFixture(harness.fixture, GridHarness);
  const openDrawer = async () => {
    await visit();
    await (await (await grid()).getRows())[0].doubleClickCell(1);
    await delayed();
    await answerOne();
    await delayed();
    await answerOne();
    expect(TestBed.inject(Router).url).toContain('item=playlist:p1');
  };

  it('S13.1.2: list', async () => {
    await visit();
    const text = rows().map((r) =>
      [...r.querySelectorAll('[role=gridcell]')].map((c) =>
        c.textContent?.trim(),
      ),
    );
    expect(text).toEqual([
      ['Late night', 'Manual', '2', '—'],
      ['Loved', 'Smart', '1,234', 'loved:true'],
    ]);
    expect(rows()[0].querySelector('a')?.getAttribute('href')).toBe(
      '/playlists/p1',
    );
    expect(el().textContent).toContain('Neither touches Music.app');
    expect(BUILT_SECTIONS.flatMap((s) => s.items).map((i) => i.href)).toContain(
      '/playlists',
    );
  });

  it('S13.1.2: create', async () => {
    await visit();
    button('app-playlists-page', 'New playlist').click();
    await next();
    const dialog = 'app-new-playlist-dialog';
    expect(button(dialog, 'Create').disabled).toBe(true);
    await type(body<HTMLInputElement>(`${dialog} input`), '  Morning ');
    button(dialog, 'Create').click();
    await next();

    const isCreate = { method: 'POST', url: '/v1/playlists' };
    const preview = http.expectOne(isCreate);
    expect(preview.request.body).toEqual({
      name: 'Morning',
      ids: [],
      dryRun: true,
    });
    preview.flush(plan('Morning', {}, { name: 'Morning' }));
    await next();
    expect(body('app-dry-run-dialog').textContent).toContain(
      '1 playlist will change',
    );
    button('app-dry-run-dialog', 'Apply').click();
    await next();
    const apply = http.expectOne(isCreate);
    expect(apply.request.body).toEqual({
      name: 'Morning',
      ids: [],
      dryRun: false,
      planToken: 'tok',
    });
    apply.flush({ batchId: 'b1', playlistId: 'p3' });
    await next();
    expect(TestBed.inject(Router).url).toBe('/playlists/p3');
  });

  it('S13.1.2: panel', async () => {
    await visit();
    await (await (await grid()).getRows())[0].clickCell(1);
    await delayed();
    await answerOne();
    const panel = el().querySelector('app-details-panel')!;
    expect(panel.querySelector('h2')?.textContent?.trim()).toBe('Late night');
    expect(panel.textContent).toContain('Manual playlist');
    expect(panel.querySelector('dl')?.textContent).toContain('Tracks');
    expect(panel.querySelector('dl')?.textContent).not.toContain('Query');
    expect(TestBed.inject(Router).url).toBe('/playlists');
  });

  it('S13.1.2: rename', async () => {
    await openDrawer();
    const drawer = 'app-media-editor-panel';
    expect(body(`${drawer} h2`).textContent?.trim()).toBe('Late night');
    expect(button(drawer, 'Clean tags')).toBeUndefined();
    expect(button(drawer, 'Save').disabled).toBe(true);
    await type(
      body<HTMLInputElement>('app-playlist-form input'),
      'Later night',
    );
    button(drawer, 'Save').click();
    await next();

    const isPatch = { method: 'PATCH', url: '/v1/playlists/p1' };
    const preview = http.expectOne(isPatch);
    expect(preview.request.body).toEqual({
      name: 'Later night',
      dryRun: true,
    });
    preview.flush(
      plan('Late night', { name: 'Late night' }, { name: 'Later night' }),
    );
    await next();
    button('app-dry-run-dialog', 'Apply').click();
    await next();
    const apply = http.expectOne(isPatch);
    expect(apply.request.body).toEqual({
      name: 'Later night',
      dryRun: false,
      planToken: 'tok',
    });
    apply.flush({ batchId: 'b1', playlistId: 'p1' });
    await next();
    await answerList([p1, p2]);
    await delayed();
    await answerOne();
    expect(button(drawer, 'Save').disabled).toBe(true);
  });

  it('S13.1.2: delete', async () => {
    const toasts = vi.spyOn(TestBed.inject(RnfToasts), 'show');
    await openDrawer();
    button('app-media-editor-panel', 'Delete playlist').click();
    await next();

    const isDelete = (r: { method: string; url: string }) =>
      r.method === 'DELETE' && r.url.includes('/v1/playlists/p1');
    const preview = http.expectOne(isDelete);
    expect(preview.request.urlWithParams).toContain('dryRun=true');
    preview.flush(plan('Late night', { name: 'Late night' }, {}));
    await next();
    button('app-dry-run-dialog', 'Apply').click();
    await next();
    const apply = http.expectOne(isDelete);
    expect(apply.request.urlWithParams).toContain('dryRun=false');
    expect(apply.request.urlWithParams).toContain('planToken=tok');
    apply.flush({ batchId: 'b1', playlistId: 'p1' });
    await next();
    await answerList([p2]);
    await delayed();
    // The deleted row's place is taken by the next one, which the panel shows.
    for (const req of http.match((r) => r.url.endsWith('/v1/playlists/p2'))) {
      req.flush({ ...p2, ids: [] });
    }
    await next();
    expect(body('app-media-editor-panel')).toBeNull();
    expect(toasts).toHaveBeenCalledWith(
      expect.objectContaining({
        action: expect.objectContaining({ label: 'Undo' }),
      }),
    );
  });

  const isTracks = (r: { method: string; url: string }) =>
    r.method === 'GET' && /\/v1\/tracks(\?|$)/.test(r.url);
  const answerCount = async (query: string, totalSize: number) => {
    const req = http.expectOne(isTracks);
    expect(req.request.urlWithParams).toContain('pageSize=1');
    const url = new URL(req.request.urlWithParams, 'http://localhost');
    expect(url.searchParams.get('q')).toBe(query);
    req.flush({ items: [], nextPageToken: null, totalSize });
    await next();
  };

  it('S13.2.1: create', async () => {
    await visit();
    button('app-playlists-page', 'New smart playlist').click();
    await next();
    const dialog = 'app-smart-playlist-dialog';
    const inputs = () => [
      ...body(dialog).querySelectorAll<HTMLInputElement>('input'),
    ];
    expect(body(dialog).textContent).toContain(
      'Use the same beets query syntax as Library search.',
    );
    expect(inputs()[1].placeholder).toBe('genres:jazz year:2000..');
    expect(button(dialog, 'Create').disabled).toBe(true);
    await type(inputs()[0], 'Jazz');
    expect(button(dialog, 'Create').disabled).toBe(true);
    await type(inputs()[1], 'year:abc..');

    button(dialog, 'Validate').click();
    await next();
    http.expectOne(isTracks).flush(
      {
        type: '/problems/invalid-query',
        title: 'Error',
        status: 422,
        detail: 'bad year',
      },
      {
        status: 422,
        statusText: 'Error',
        headers: { 'Content-Type': 'application/problem+json' },
      },
    );
    await next();
    expect(body(dialog).textContent).toContain('bad year');

    await type(inputs()[1], ' genres:jazz ');
    expect(body(dialog).textContent).not.toContain('bad year');
    button(dialog, 'Validate').click();
    await next();
    await answerCount('genres:jazz', 1234);
    expect(body(dialog).textContent).toContain('Valid query · 1,234 matches');

    button(dialog, 'Create').click();
    await next();
    await answerCount('genres:jazz', 1234);
    const isCreate = { method: 'POST', url: '/v1/playlists' };
    const preview = http.expectOne(isCreate);
    expect(preview.request.body).toEqual({
      name: 'Jazz',
      kind: 'smart',
      query: 'genres:jazz',
      dryRun: true,
    });
    preview.flush(plan('Jazz', {}, { name: 'Jazz' }));
    await next();
    button('app-dry-run-dialog', 'Apply').click();
    await next();
    http.expectOne(isCreate).flush({ batchId: 'b1', playlistId: 'p3' });
    await next();
    expect(TestBed.inject(Router).url).toBe('/playlists/p3');
  });

  it('S13.2.1: edit', async () => {
    const smart = playlist('p1', 'Late night', {
      kind: 'smart',
      query: 'loved:true',
    });
    await harness.navigateByUrl('/playlists');
    await next();
    await answerList([smart]);
    await (await (await grid()).getRows())[0].doubleClickCell(1);
    await delayed();
    await answerOne(smart);
    await delayed();
    await answerOne(smart);

    const drawer = 'app-media-editor-panel';
    const form = 'app-playlist-form';
    const query = () =>
      body(form).querySelectorAll<HTMLInputElement>('input')[1];
    expect(body(form).textContent).toContain('Smart query');
    expect(query().value).toBe('loved:true');
    expect(button(drawer, 'Save').disabled).toBe(true);

    await type(query(), ' ');
    expect(body(form).textContent).toContain(
      'A smart playlist requires a query.',
    );
    expect(button(drawer, 'Save').disabled).toBe(true);

    await type(query(), 'genres:jazz');
    button(form, 'Validate').click();
    await next();
    await answerCount('genres:jazz', 7);
    expect(body(form).textContent).toContain('Valid query · 7 matches');

    button(drawer, 'Save').click();
    await next();
    const isPatch = { method: 'PATCH', url: '/v1/playlists/p1' };
    const preview = http.expectOne(isPatch);
    expect(preview.request.body).toEqual({
      query: 'genres:jazz',
      dryRun: true,
    });
    preview.flush(
      plan('Late night', { query: 'loved:true' }, { query: 'genres:jazz' }),
    );
    await next();
    button('app-dry-run-dialog', 'Apply').click();
    await next();
    http.expectOne(isPatch).flush({ batchId: 'b1', playlistId: 'p1' });
    await next();
    const saved = { ...smart, query: 'genres:jazz' };
    await answerList([saved]);
    await delayed();
    await answerOne(saved);
  });
});
