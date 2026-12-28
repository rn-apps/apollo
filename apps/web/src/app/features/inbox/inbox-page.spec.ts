import { TestbedHarnessEnvironment } from '@angular/cdk/testing/testbed';
import { provideHttpClient } from '@angular/common/http';
import {
  HttpTestingController,
  provideHttpClientTesting,
} from '@angular/common/http/testing';
import { ApplicationInitStatus, signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import {
  Invalidation,
  provideCommandRegistry,
  provideRnForgeCoreConfig,
} from '@rn-forge/ng/core';
import { provideRnfToasts, RnfToasts } from '@rn-forge/ng-tailwind';
import { GridHarness } from '@rn-forge/ng-tailwind/testing';
import type { InboxFileOut } from '../../api/client';
import { provideApiClient } from '../../core/api-client';
import { LiveState } from '../../core/live/live-state';
import { ApiUndoAdapter } from '../../domain/dry-run/api-undo-adapter';
import { UNDO_ADAPTER } from '../../domain/dry-run/dry-run-flow';
import { inboxEditorProviders } from '../../domain/media-editor/inbox-editor-providers';
import { Player } from '../../domain/player/player';
import { InboxPage } from './inbox-page';

const file = (
  path: string,
  extra: Partial<InboxFileOut> = {},
): InboxFileOut => ({
  path,
  name: path.slice(path.lastIndexOf('/') + 1),
  filesize: 1,
  mtime: 1,
  check: { state: 'ready', missing: [], leftovers: [] },
  ...extra,
});

const f1 = file('a/b.mp3', {
  title: 'Hua',
  artist: 'Ann',
  album: 'First',
  length: 61,
  hasArtwork: true,
});
const f2 = file('c d.mp3', { hasArtwork: false });
const page = (items: InboxFileOut[]) => ({
  items,
  nextPageToken: null,
  totalSize: items.length,
  states: {},
  missing: {},
});

const isList = (r: { method: string; url: string }) =>
  r.method === 'GET' && /\/v1\/inbox(\?|$)/.test(r.url);
const isProbe = (r: { url: string }) => r.url.includes('/v1/inbox/probe');

const item1 = {
  key: 'inbox:a/b.mp3',
  title: 'Hua',
  artist: 'Ann',
  src: '/v1/inbox/audio?path=a%2Fb.mp3',
  artworkSrc: '/v1/inbox/artwork?path=a%2Fb.mp3',
};
const item2 = {
  key: 'inbox:c d.mp3',
  title: 'c d.mp3',
  artist: '',
  src: '/v1/inbox/audio?path=c%20d.mp3',
  artworkSrc: null,
};

describe('inbox page', () => {
  let http: HttpTestingController;
  const width = window.innerWidth;

  const setWidth = (value: number) => {
    Object.defineProperty(window, 'innerWidth', {
      configurable: true,
      value,
    });
    window.dispatchEvent(new Event('resize'));
  };

  beforeAll(() => {
    HTMLElement.prototype.scrollTo ??= () => undefined;
  });

  beforeEach(async () => {
    localStorage.clear();
    setWidth(1024);
    TestBed.configureTestingModule({
      providers: [
        provideRouter([
          {
            path: 'inbox',
            component: InboxPage,
            providers: inboxEditorProviders(),
          },
        ]),
        provideHttpClient(),
        provideHttpClientTesting(),
        ...provideApiClient(),
        provideCommandRegistry({}),
        provideRnfToasts({ closeLabel: 'Dismiss' }),
        provideRnForgeCoreConfig({ appName: 'apollo' }),
        { provide: UNDO_ADAPTER, useClass: ApiUndoAdapter },
        {
          provide: LiveState,
          useValue: { status: signal(null), lastFrames: signal(new Map()) },
        },
      ],
    });
    await TestBed.inject(ApplicationInitStatus).donePromise;
    http = TestBed.inject(HttpTestingController);
  });

  afterEach(() => setWidth(width));

  const settle = async (fixture: ComponentFixture<unknown>) => {
    for (let i = 0; i < 4; i++) {
      fixture.detectChanges();
      await fixture.whenStable();
    }
    await new Promise((r) => setTimeout(r));
    fixture.detectChanges();
  };

  const open = async (url = '/inbox', items = [f1, f2]) => {
    const harness = await RouterTestingHarness.create();
    const el = harness.fixture.nativeElement as HTMLElement;
    el.style.cssText = 'height: 400px; display: block';
    await harness.navigateByUrl(url, InboxPage);
    await settle(harness.fixture);
    const req = http.expectOne(isList);
    req.flush(page(items));
    await settle(harness.fixture);
    const grid = await TestbedHarnessEnvironment.harnessForFixture(
      harness.fixture,
      GridHarness,
    );
    return { harness, el, grid, req };
  };

  const answerProbe = async (
    harness: RouterTestingHarness,
    body: InboxFileOut,
  ) => {
    await new Promise((r) => setTimeout(r, 200));
    await settle(harness.fixture);
    const probes = http.match(isProbe);
    for (const req of probes) req.flush(body);
    for (const req of http.match((r) => r.url.includes('/v1/fields'))) {
      req.flush({
        items: [
          {
            name: 'album',
            label: 'Album',
            kind: 'text',
            group: 'identity',
            order: 1,
          },
        ],
      });
    }
    await settle(harness.fixture);
    return probes;
  };

  const button = (root: ParentNode, label: string) =>
    Array.from(root.querySelectorAll('button')).find(
      (b) => b.textContent?.trim() === label,
    );

  it('S8.1.3: lists files', async () => {
    const { el, grid } = await open();
    expect((await grid.getHeaders()).map((h) => h.trim())).toEqual([
      'Artwork',
      'Title',
      'Album',
      'Time',
    ]);
    expect(el.querySelector('h1')?.textContent?.trim()).toBe('Inbox');
    expect(
      el.querySelector('[data-testid=hero-meta]')?.textContent?.trim(),
    ).toBe('Files waiting to join the library');
    const rows = await grid.getRows();
    expect((await rows[1].getCellTexts())[1]).toContain('c d.mp3');
    const images = Array.from(el.querySelectorAll('rnf-grid img'));
    expect(images.map((i) => i.getAttribute('src'))).toEqual([
      '/v1/inbox/artwork?path=a%2Fb.mp3&size=64',
    ]);
  });

  it('S8.1.3: phone', async () => {
    setWidth(400);
    const { grid } = await open();
    expect((await grid.getHeaders()).map((h) => h.trim())).toEqual(['Title']);
  });

  it('S8.1.3: panel and drawer', async () => {
    setWidth(1280);
    const { harness, el, grid } = await open();
    await (await grid.getRows())[0].clickCell(1);
    await settle(harness.fixture);
    await answerProbe(harness, f1);
    const panel = el.querySelector('app-details-panel')!;
    expect(panel.querySelector('h2')?.textContent?.trim()).toBe('Hua');
    expect(panel.querySelector('img')?.getAttribute('src')).toBe(
      '/v1/inbox/artwork?path=a%2Fb.mp3&size=512',
    );
    expect(panel.textContent).toContain('Ann');
    expect(panel.textContent).toContain('First');

    await (await grid.getRows())[0].doubleClickCell(1);
    await settle(harness.fixture);
    await answerProbe(harness, f1);
    expect(decodeURIComponent(TestBed.inject(Router).url)).toContain(
      'item=inbox:a/b.mp3',
    );
    expect(
      document.body.querySelector('app-media-editor-panel h2')?.textContent,
    ).toContain('Hua');
  });

  it('S8.1.3: url state', async () => {
    const { harness, req } = await open(
      '/inbox?q=hua&sort=title-&item=inbox:a%2Fb.mp3',
    );
    const params = new URL(req.request.urlWithParams, 'http://x').searchParams;
    expect(params.get('q')).toBe('hua');
    expect(params.get('sort')).toBe('title-');
    const probes = await answerProbe(harness, f1);
    expect(
      new URL(probes[0].request.urlWithParams, 'http://x').searchParams.get(
        'path',
      ),
    ).toBe('a/b.mp3');
    expect(
      document.body.querySelector('app-media-editor-panel'),
    ).not.toBeNull();
  });

  it('S8.1.3: search', async () => {
    const { el } = await open();
    expect(
      el.querySelector('input[type=search]')?.getAttribute('placeholder'),
    ).toBe('Search the inbox…');
    expect(
      Array.from(el.querySelectorAll('button')).some((b) =>
        b.textContent?.trim().startsWith('Filters'),
      ),
    ).toBe(false);
  });

  it('S8.1.3: play', async () => {
    setWidth(1280);
    const play = vi
      .spyOn(TestBed.inject(Player), 'play')
      .mockImplementation(() => undefined);
    const { harness, el, grid } = await open();

    button(el, 'Play all')!.click();
    await settle(harness.fixture);
    http.expectOne(isList).flush(page([f1, f2]));
    await settle(harness.fixture);
    expect(play).toHaveBeenLastCalledWith([item1, item2]);

    await (await grid.getRows())[0].clickCell(1);
    await settle(harness.fixture);
    await answerProbe(harness, f1);
    button(el.querySelector('app-details-panel')!, 'Play')!.click();
    expect(play).toHaveBeenLastCalledWith([item1]);

    const rows = await grid.getRows();
    await rows[0].toggleCheckbox();
    await rows[1].toggleCheckbox();
    await settle(harness.fixture);
    button(el, 'Play 2')!.click();
    expect(play).toHaveBeenLastCalledWith([item1, item2]);
    expect(play).toHaveBeenCalledTimes(3);
  });

  it('S8.1.3: refreshes', async () => {
    const { harness } = await open();
    const invalidation = TestBed.inject(Invalidation);
    invalidation.invalidate('tracks');
    await settle(harness.fixture);
    http.expectNone(isList);
    invalidation.invalidate('inbox');
    await settle(harness.fixture);
    http.expectOne(isList).flush(page([f1]));
  });

  it('S8.1.3: empty', async () => {
    const { harness, el } = await open('/inbox', []);
    const heading = () =>
      el.querySelector('[data-testid=workspace-empty]')?.textContent?.trim();
    const hint = () => el.querySelector('[data-testid=workspace-empty-hint]');
    expect(heading()).toBe('Nothing waiting');
    expect(hint()?.textContent?.trim()).toBe(
      'Imported and downloaded files arrive here before they join the library',
    );
    await harness.navigateByUrl('/inbox?q=zzz');
    await settle(harness.fixture);
    http.expectOne(isList).flush(page([]));
    await settle(harness.fixture);
    expect(heading()).toBe('No files match');
    expect(hint()).toBeNull();
  });

  const isIntake = (r: { url: string }) => r.url.endsWith('/v1/intake/onboard');

  const openImport = async (harness: RouterTestingHarness, el: HTMLElement) => {
    button(el, 'Import file or folder')!.click();
    await settle(harness.fixture);
    return document.body.querySelector('app-import-dialog')!;
  };

  it('S8.5.2: hero action', async () => {
    const { harness, el } = await open();
    const dialog = await openImport(harness, el);
    expect(dialog.querySelector('h2')?.textContent?.trim()).toBe(
      'Import file or folder',
    );
    expect(dialog.querySelector('textarea')).not.toBeNull();
    expect(dialog.textContent).toContain('One file or folder per line');
  });

  it('S8.5.2: progress', async () => {
    const { harness, el, grid } = await open();
    const navigate = vi
      .spyOn(TestBed.inject(Router), 'navigate')
      .mockResolvedValue(true);
    const dialog = await openImport(harness, el);
    const textarea = dialog.querySelector('textarea')!;
    textarea.value = '/m/new.mp3';
    textarea.dispatchEvent(new Event('input'));
    await new Promise((r) => setTimeout(r, 450));
    http.expectOne(isIntake).flush({
      files: [{ path: '/m/new.mp3', size: 1 }],
      fileCount: 1,
      totalSize: 1,
      truncated: false,
      planToken: 't1',
    });
    await settle(harness.fixture);
    button(dialog, 'Import 1 file')!.click();
    await settle(harness.fixture);
    http
      .expectOne(isIntake)
      .flush({ jobId: 'j1' }, { status: 202, statusText: 'Accepted' });
    await settle(harness.fixture);
    expect(document.body.querySelector('app-import-dialog')).toBeNull();

    const toast = TestBed.inject(RnfToasts).toasts()[0].options;
    expect(toast.message).toBe('Import started');
    expect(toast.tone).toBe('success');
    expect(toast.action?.label).toBe('View job');
    toast.action!.run();
    expect(navigate).toHaveBeenCalledWith(['/jobs', 'j1']);

    TestBed.inject(Invalidation).invalidate('inbox');
    await settle(harness.fixture);
    http.expectOne(isList).flush(page([f1, f2, file('x/new.mp3')]));
    await settle(harness.fixture);
    const rows = await grid.getRows();
    expect((await rows[2].getCellTexts())[1]).toContain('new.mp3');
  });

  it('S8.1.4: discard', async () => {
    const { harness, el, grid } = await open();
    const isDiscard = (r: { method: string; url: string }) =>
      r.method === 'DELETE' && r.url.endsWith('/v1/inbox');
    const rows = await grid.getRows();
    await rows[0].toggleCheckbox();
    await rows[1].toggleCheckbox();
    await settle(harness.fixture);

    const actions = Array.from(
      el.querySelectorAll('rnf-toolbar button'),
    ).filter((b) => /^(Edit|Play|Discard) /.test(b.textContent!.trim()));
    const last = actions[actions.length - 1];
    expect(last.textContent?.trim()).toBe('Discard 2');
    expect(last.getAttribute('data-variant')).toBe('danger');

    (last as HTMLButtonElement).click();
    await settle(harness.fixture);
    const preview = http.expectOne(isDiscard);
    expect(preview.request.body).toEqual({
      paths: ['a/b.mp3', 'c d.mp3'],
      dryRun: true,
    });
    preview.flush({
      items: [f1, f2].map((f) => ({
        target: `inbox:${f.path}`,
        path: f.path,
        before: {},
        after: {},
      })),
      refusals: [],
      affected: 2,
      truncated: false,
      planToken: 't1',
    });
    await settle(harness.fixture);
    const dialog = document.body.querySelector('app-dry-run-dialog')!;
    expect(dialog.querySelector('h2')?.textContent?.trim()).toBe(
      'Discard 2 files',
    );
    expect(dialog.textContent).toContain('2 files will change');
    expect(dialog.textContent).toContain('a/b.mp3');
    expect(dialog.textContent).toContain('Trash');

    button(dialog, 'Apply')!.click();
    await settle(harness.fixture);
    const apply = http.expectOne(isDiscard);
    expect(apply.request.body).toEqual({
      paths: ['a/b.mp3', 'c d.mp3'],
      dryRun: false,
      planToken: 't1',
    });
    apply.flush({ batchId: 'b1', changed: 2, failed: [] });
    await settle(harness.fixture);

    const toasts = TestBed.inject(RnfToasts).toasts();
    expect(toasts[0].options.action?.label).toBe('Undo');
    http.expectOne(isList).flush(page([]));
    await settle(harness.fixture);
    expect(el.querySelector('rnf-toolbar')).toBeNull();
  });
});
