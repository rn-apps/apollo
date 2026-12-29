import { Dialog } from '@angular/cdk/dialog';
import { TestbedHarnessEnvironment } from '@angular/cdk/testing/testbed';
import { provideHttpClient } from '@angular/common/http';
import {
  HttpTestingController,
  provideHttpClientTesting,
} from '@angular/common/http/testing';
import { ApplicationInitStatus, signal, WritableSignal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import {
  Invalidation,
  provideCommandRegistry,
  provideRnForgeCoreConfig,
} from '@rn-forge/ng/core';
import { provideRnfToasts, RnfToasts } from '@rn-forge/ng-tailwind';
import {
  ColumnManagerHarness,
  GridHarness,
} from '@rn-forge/ng-tailwind/testing';
import type { InboxFileOut } from '../../api/client';
import { provideApiClient } from '../../core/api-client';
import { LiveState } from '../../core/live/live-state';
import { ApiUndoAdapter } from '../../domain/dry-run/api-undo-adapter';
import { UNDO_ADAPTER } from '../../domain/dry-run/dry-run-flow';
import { inboxEditorProviders } from '../../domain/media-editor/inbox-editor-providers';
import { Player } from '../../domain/player/player';
import { InboxPage } from './inbox-page';
import { Promotion } from './promotion';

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
const page = (
  items: InboxFileOut[],
  states: Record<string, number> = {},
  missing: Record<string, number> = {},
) => ({
  items,
  nextPageToken: null,
  totalSize: items.length,
  states,
  missing,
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
      'Tags',
      'Length',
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
    ).toBe(true);
  });

  const filtersButton = (el: HTMLElement) =>
    Array.from(el.querySelectorAll('form[role=search] button')).find((b) =>
      b.textContent?.trim().startsWith('Filters'),
    ) as HTMLButtonElement | undefined;
  const dialogEl = () =>
    document.body.querySelector<HTMLElement>('[role=dialog]')!;
  const fieldLabels = () =>
    Array.from(dialogEl().querySelectorAll('.rnf-field-label')).map((l) =>
      l.textContent?.trim(),
    );
  const genreInput = () =>
    Array.from(dialogEl().querySelectorAll('rnf-field'))
      .find(
        (f) =>
          f.querySelector('.rnf-field-label')?.textContent?.trim() === 'Genre',
      )!
      .querySelector('input')!;
  const listQuery = (req: { request: { urlWithParams: string } }) =>
    new URL(req.request.urlWithParams, 'http://x').searchParams.get('q');

  it('S8.1.6: filters', async () => {
    const { harness, el } = await open();
    filtersButton(el)!.click();
    await settle(harness.fixture);
    expect(fieldLabels()).toEqual([
      'Title',
      'Artist',
      'Album',
      'Album artist',
      'Genre',
      'Year',
    ]);
    const genre = genreInput();
    genre.dispatchEvent(new Event('focusin', { bubbles: true }));
    genre.value = 'ro';
    genre.dispatchEvent(new Event('input', { bubbles: true }));
    await settle(harness.fixture);
    await new Promise((r) => setTimeout(r, 250));
    http
      .expectOne((r) => r.url.startsWith('/v1/facets/genres'))
      .flush({
        field: 'genres',
        values: [{ value: 'Rock', count: 1 }],
        truncated: false,
      });
    await settle(harness.fixture);
    document.body.querySelector<HTMLElement>('[role=option]')!.click();
    await settle(harness.fixture);
    button(dialogEl(), 'Apply')!.click();
    await settle(harness.fixture);
    const filtered = http.expectOne(isList);
    expect(listQuery(filtered)).toBe("genres:'Rock'");
    filtered.flush(page([f1]));
    await settle(harness.fixture);

    const chips = el.querySelector('[data-testid=workspace-chips]')!;
    expect(chips.textContent).toContain('Genre contains Rock');
    chips
      .querySelector<HTMLElement>('[aria-label="Remove Genre contains Rock"]')!
      .click();
    await settle(harness.fixture);
    const cleared = http.expectOne(isList);
    expect(listQuery(cleared)).toBeFalsy();
    cleared.flush(page([f1, f2]));
    TestBed.inject(Dialog).closeAll();
  });

  it('S8.1.6: apostrophe', async () => {
    const { harness, el } = await open();
    const box = el.querySelector<HTMLInputElement>('input[type=search]')!;
    box.value = "don't";
    box.dispatchEvent(new Event('input'));
    await settle(harness.fixture);
    expect(filtersButton(el)!.getAttribute('aria-disabled')).toBeNull();
    filtersButton(el)!.click();
    await settle(harness.fixture);
    const genre = genreInput();
    genre.value = 'Jazz';
    genre.dispatchEvent(new Event('input', { bubbles: true }));
    await settle(harness.fixture);
    button(dialogEl(), 'Apply')!.click();
    await settle(harness.fixture);
    const req = http.expectOne(isList);
    expect(listQuery(req)).toBe("don't genres:'Jazz'");
    expect(
      TestBed.inject(Router).parseUrl(TestBed.inject(Router).url).queryParams[
        'q'
      ],
    ).toBe("don't genres:'Jazz'");
    req.flush(page([f1]));
    TestBed.inject(Dialog).closeAll();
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

  it('S12.1.2: actions', async () => {
    const { harness } = await open('/inbox?action=import');
    expect(
      document.body.querySelector('app-import-dialog h2')?.textContent?.trim(),
    ).toBe('Import file or folder');
    expect(TestBed.inject(Router).url).toBe('/inbox');
  });

  it('S12.1.2: actions', async () => {
    (TestBed.inject(LiveState).status as WritableSignal<unknown>).set({
      capabilities: { download: { available: true } },
    });
    await open('/inbox?action=download');
    expect(
      document.body
        .querySelector('app-download-dialog h2')
        ?.textContent?.trim(),
    ).toBe('Download to inbox');
    expect(TestBed.inject(Router).url).toBe('/inbox');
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

  const setStatus = async (
    harness: RouterTestingHarness,
    download: { available: boolean; reason?: string },
  ) => {
    (TestBed.inject(LiveState).status as WritableSignal<unknown>).set({
      capabilities: { download },
    });
    await settle(harness.fixture);
  };

  const hero = (el: HTMLElement, label: string) => button(el, label)!;

  const variants = (el: HTMLElement) =>
    ['Download', 'Import file or folder'].map((label) =>
      hero(el, label).getAttribute('data-variant'),
    );

  const downloadDialog = () =>
    document.body.querySelector<HTMLElement>('app-download-dialog');

  it('S9.1.2: hero', async () => {
    const { harness, el, grid } = await open();
    await setStatus(harness, { available: true });
    expect(
      hero(el, 'Download').compareDocumentPosition(
        hero(el, 'Import file or folder'),
      ) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    expect(variants(el)).toEqual(['primary', 'secondary']);

    const rows = await grid.getRows();
    await rows[0].toggleCheckbox();
    await settle(harness.fixture);
    expect(variants(el)).toEqual(['secondary', 'secondary']);
    await rows[0].toggleCheckbox();
    await settle(harness.fixture);
    expect(variants(el)).toEqual(['primary', 'secondary']);
  });

  const isJobs = (r: { method: string; url: string }) =>
    r.method === 'POST' && r.url.endsWith('/v1/jobs');

  it('S9.1.2: queue', async () => {
    const { harness, el } = await open();
    await setStatus(harness, { available: true });
    const openDownload = async () => {
      hero(el, 'Download').click();
      await settle(harness.fixture);
      return downloadDialog()!;
    };
    const type = async (dialog: HTMLElement, value: string) => {
      const input = dialog.querySelector('input')!;
      input.value = value;
      input.dispatchEvent(new Event('input'));
      await settle(harness.fixture);
    };
    const queue = (dialog: HTMLElement) =>
      button(dialog, 'Queue downloads') as HTMLButtonElement;

    let dialog = await openDownload();
    expect(dialog.querySelector('h2')?.textContent?.trim()).toBe(
      'Download to inbox',
    );
    expect(dialog.textContent).toContain(
      "Downloading audio may violate a service's terms. You are responsible for rights to the content.",
    );
    expect(dialog.querySelector('label')?.textContent?.trim()).toBe('URL 1');
    const input = dialog.querySelector('input')!;
    expect(input.type).toBe('url');
    expect(input.placeholder).toBe('https://…');
    expect(queue(dialog).disabled).toBe(true);
    await type(dialog, '   ');
    expect(queue(dialog).disabled).toBe(true);

    await type(dialog, ' https://example.com/v ');
    expect(queue(dialog).disabled).toBe(false);
    queue(dialog).click();
    await settle(harness.fixture);
    const first = http.expectOne(isJobs);
    expect(first.request.body).toEqual({
      type: 'download',
      payload: { url: 'https://example.com/v' },
    });
    expect(queue(dialog).disabled).toBe(true);
    first.flush(
      {
        type: '/problems/validation',
        title: 'Invalid',
        status: 422,
        errors: [{ pointer: 'payload.url', detail: 'Not an http URL' }],
      },
      {
        status: 422,
        statusText: 'Unprocessable Content',
        headers: { 'Content-Type': 'application/problem+json' },
      },
    );
    await settle(harness.fixture);
    expect(dialog.textContent).toContain('Not an http URL');
    // A url input strips the spaces itself.
    expect(input.value).toBe('https://example.com/v');

    // Enter submits the form through its default button.
    const form = dialog.querySelector('form')!;
    expect(queue(dialog).type).toBe('submit');
    expect(queue(dialog).form).toBe(form);
    form.dispatchEvent(new Event('submit', { cancelable: true }));
    await settle(harness.fixture);
    const second = http.expectOne(isJobs);
    expect(second.request.body).toEqual(first.request.body);
    second.flush({ jobId: 'j1' }, { status: 202, statusText: 'Accepted' });
    await settle(harness.fixture);
    expect(dialog.querySelector('form')).toBeNull();
    const progress = dialog.querySelector('app-job-progress')!;
    expect(progress.getAttribute('data-variant')).toBe('row');
    expect(progress.textContent).toContain('pending');
    const link = progress.querySelector('a')!;
    expect(link.getAttribute('href')).toBe('/jobs/j1');
    expect(queue(dialog)).toBeUndefined();
    button(dialog, 'Close')!.click();
    await settle(harness.fixture);
    expect(downloadDialog()).toBeNull();

    dialog = await openDownload();
    await type(dialog, 'https://example.com/w');
    queue(dialog).click();
    await settle(harness.fixture);
    http
      .expectOne(isJobs)
      .flush({ jobId: 'j2' }, { status: 202, statusText: 'Accepted' });
    await settle(harness.fixture);
    vi.spyOn(TestBed.inject(Router), 'navigateByUrl').mockResolvedValue(true);
    dialog.querySelector('a')!.click();
    await settle(harness.fixture);
    expect(downloadDialog()).toBeNull();
  });

  it('S9.1.2: unavailable', async () => {
    const { harness, el } = await open();
    const refused = async (reason: string) => {
      const download = hero(el, 'Download');
      expect(download.getAttribute('aria-disabled')).toBe('true');
      const described = (download.getAttribute('aria-describedby') ?? '')
        .split(' ')
        .map((id) => document.getElementById(id)?.textContent ?? '')
        .join(' ');
      expect(described).toContain(reason);
      download.click();
      await settle(harness.fixture);
      expect(downloadDialog()).toBeNull();
    };
    await refused('Waiting for the API');
    await setStatus(harness, {
      available: false,
      reason: 'yt-dlp is not installed',
    });
    await refused('yt-dlp is not installed');
    await setStatus(harness, { available: true });
    expect(hero(el, 'Download').getAttribute('aria-disabled')).not.toBe('true');
    expect(hero(el, 'Download').hasAttribute('disabled')).toBe(false);
  });

  it('S9.1.2: columns', async () => {
    setWidth(1280);
    const { harness } = await open();
    const manager = await TestbedHarnessEnvironment.loader(
      harness.fixture,
    ).getHarness(ColumnManagerHarness);
    const listed = await manager.getColumns();
    expect(listed).toContainEqual({ name: 'Source', visible: false });
    expect(listed).toContainEqual({ name: 'Job', visible: false });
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

  const lacking = (path: string, title: string, missing = ['language']) =>
    file(path, {
      title,
      check: {
        state: 'needs-tags',
        missing: missing as InboxFileOut['check']['missing'],
        leftovers: [],
      },
    });

  const params = (req: { request: { urlWithParams: string } }) =>
    new URL(req.request.urlWithParams, 'http://x').searchParams;

  const segments = (el: HTMLElement) =>
    Array.from(el.querySelectorAll('rnf-segmented-control label'));

  const segmentTexts = (el: HTMLElement) =>
    segments(el).map((l) => l.textContent?.replace(/\s+/g, ' ').trim());

  const checkedSegment = (el: HTMLElement) =>
    segmentTexts(el)[
      segments(el).findIndex((l) => l.querySelector('input')!.checked)
    ];

  const choose = async (
    harness: RouterTestingHarness,
    el: HTMLElement,
    name: string,
  ) => {
    segments(el)
      .find((l) => l.textContent?.trim().startsWith(name))!
      .querySelector('input')!
      .click();
    await settle(harness.fixture);
  };

  const missingButton = (el: HTMLElement) =>
    Array.from(el.querySelectorAll('button')).find((b) =>
      /^Missing(:|$)/.test(b.textContent!.trim()),
    )!;

  const menuItems = () =>
    Array.from(
      document.body.querySelectorAll<HTMLButtonElement>(
        'rnf-menu [role=menuitemradio]',
      ),
    );

  const pickMissing = async (
    harness: RouterTestingHarness,
    el: HTMLElement,
    name: string,
  ) => {
    missingButton(el).click();
    await settle(harness.fixture);
    menuItems()
      .find((b) => b.textContent?.trim().startsWith(name))!
      .click();
    await settle(harness.fixture);
  };

  const states = { ready: 1, 'needs-tags': 2, unreadable: 1 };

  it('S8.3.2: filters', async () => {
    const { harness, el } = await open();
    const reload = async () => {
      const req = http.expectOne(isList);
      req.flush(page([f1], states, { language: 2 }));
      await settle(harness.fixture);
      return params(req);
    };
    TestBed.inject(Invalidation).invalidate('inbox');
    await settle(harness.fixture);
    await reload();
    expect(segmentTexts(el)).toEqual(['All 4', 'Ready 1', 'Needs tags 2']);
    expect(checkedSegment(el)).toBe('All 4');

    await choose(harness, el, 'Needs tags');
    expect((await reload()).get('state')).toBe('needs-tags');
    await pickMissing(harness, el, 'Language');
    let sent = await reload();
    expect(sent.get('state')).toBe('needs-tags');
    expect(sent.get('missing')).toBe('language');
    expect(missingButton(el).textContent?.trim()).toBe('Missing: Language');
    const url = () => TestBed.inject(Router).url;
    expect(url()).toContain('state=needs-tags');
    expect(url()).toContain('missing=language');

    missingButton(el).click();
    await settle(harness.fixture);
    expect(
      menuItems().map((b) => b.textContent?.replace(/\s+/g, ' ').trim()),
    ).toEqual([
      'Any',
      'Title 0',
      'Album 0',
      'Album artist 0',
      'Artists 0',
      'Genres 0',
      'Composers 0',
      'Language 2',
    ]);
    menuItems()[0].click();
    await settle(harness.fixture);
    sent = await reload();
    expect(sent.get('missing')).toBeNull();
    expect(sent.get('state')).toBe('needs-tags');
    await choose(harness, el, 'All');
    expect((await reload()).get('state')).toBeNull();
    expect(url()).not.toContain('state=');

    // No file is both ready and missing a field.
    await choose(harness, el, 'Ready');
    await reload();
    await pickMissing(harness, el, 'Language');
    sent = await reload();
    expect(sent.get('state')).toBeNull();
    expect(sent.get('missing')).toBe('language');
    expect(checkedSegment(el)).toBe('All 4');
    await choose(harness, el, 'Ready');
    sent = await reload();
    expect(sent.get('state')).toBe('ready');
    expect(sent.get('missing')).toBeNull();
  });

  it('S8.3.2: filters from the URL', async () => {
    const { el, req, harness } = await open(
      '/inbox?state=needs-tags&missing=language',
    );
    expect(params(req).get('state')).toBe('needs-tags');
    expect(params(req).get('missing')).toBe('language');
    expect(checkedSegment(el)).toBe('Needs tags 0');
    expect(missingButton(el).textContent?.trim()).toBe('Missing: Language');

    await harness.navigateByUrl('/inbox?state=bogus&missing=mood');
    await settle(harness.fixture);
    const unknown = params(http.expectOne(isList));
    expect(unknown.get('state')).toBeNull();
    expect(unknown.get('missing')).toBeNull();
  });

  it('S8.3.2: chip filters', async () => {
    setWidth(1280);
    const items = [
      lacking('a.mp3', 'One', ['genres']),
      lacking('b.mp3', 'Two'),
    ];
    const { harness, el, grid } = await open('/inbox', items);
    await (await grid.getRows())[0].clickCell(1);
    await settle(harness.fixture);
    await answerProbe(harness, items[0]);
    const chip = el.querySelector<HTMLButtonElement>(
      'rnf-grid button[aria-label="Show files missing Language"]',
    )!;
    chip.click();
    await settle(harness.fixture);
    const req = http.expectOne(isList);
    expect(params(req).get('missing')).toBe('language');
    req.flush(page(items));
    const probes = await answerProbe(harness, items[0]);
    expect(probes.filter((p) => params(p).get('path') === 'b.mp3')).toEqual([]);
    expect(
      el.querySelector('app-details-panel h2')?.textContent?.trim(),
    ).not.toBe('Two');
    expect(document.body.querySelector('app-media-editor-panel')).toBeNull();
  });

  const labels: Record<string, string> = {
    language: 'Language',
    genres: 'Genres',
  };

  /** Answers every probe and field request, with the file the path names. */
  const answerFiles = async (
    harness: RouterTestingHarness,
    files: InboxFileOut[],
  ) => {
    await new Promise((r) => setTimeout(r, 200));
    await settle(harness.fixture);
    for (const req of http.match(isProbe)) {
      req.flush(files.find((f) => f.path === params(req).get('path'))!);
    }
    for (const req of http.match((r) => r.url.includes('/v1/fields'))) {
      req.flush({
        items: Object.entries(labels).map(([name, label], order) => ({
          name,
          label,
          kind: 'text',
          group: 'identity',
          order,
        })),
      });
    }
    await settle(harness.fixture);
  };

  const openDrawer = async (url: string, items: InboxFileOut[]) => {
    setWidth(1280);
    const view = await open(url, items);
    await (await view.grid.getRows())[0].clickCell(1);
    await settle(view.harness.fixture);
    await answerFiles(view.harness, items);
    await (await view.grid.getRows())[0].doubleClickCell(1);
    await settle(view.harness.fixture);
    await answerFiles(view.harness, items);
    return view;
  };

  const chips = (root: ParentNode) =>
    Array.from(
      root.querySelectorAll('ul[aria-label="Missing tags"] rnf-status-badge'),
    ).map((b) => b.textContent?.trim());

  const drawer = () =>
    document.body.querySelector<HTMLElement>('app-media-editor-panel')!;

  it('S8.3.2: one badge', async () => {
    const items = [lacking('a.mp3', 'One', ['genres', 'language'])];
    const { el } = await openDrawer('/inbox', items);
    const expected = ['Genres', 'Language'];
    expect(chips(el.querySelector('rnf-grid')!)).toEqual(expected);
    const panel = el.querySelector('app-details-panel')!;
    expect(chips(panel)).toEqual([]);
    const card = panel.querySelector('[data-testid=problem]')!.textContent;
    expect(card).toContain('Missing tags');
    expect(card).toContain('Genres');
    expect(card).toContain('Language');
    expect(panel.textContent).not.toContain('is missing');
    expect(chips(drawer())).toEqual(expected);
    expect(drawer().querySelector('ul[aria-label="Missing tags"] button')).toBe(
      null,
    );
  });

  const saveLanguage = async (harness: RouterTestingHarness) => {
    const input = Array.from(drawer().querySelectorAll('rnf-field'))
      .find(
        (f) => f.querySelector('label')?.textContent?.trim() === 'Language',
      )!
      .querySelector('input')!;
    input.value = 'eng';
    input.dispatchEvent(new Event('input'));
    await settle(harness.fixture);
    button(drawer(), 'Save')!.click();
    await settle(harness.fixture);
    http.expectOne('/v1/inbox/edit').flush({
      affected: 1,
      truncated: false,
      planToken: 'tok',
      refusals: [],
      items: [
        {
          target: 'inbox:a.mp3',
          path: 'a.mp3',
          before: {},
          after: { language: 'eng' },
        },
      ],
    });
    await settle(harness.fixture);
    button(
      document.body.querySelector('app-dry-run-dialog')!,
      'Apply',
    )!.click();
    await settle(harness.fixture);
    http.expectOne('/v1/inbox/edit').flush({ batchId: 'b1' });
    await settle(harness.fixture);
  };

  it('S8.3.2: stays current', async () => {
    const items = [lacking('a.mp3', 'One'), lacking('b.mp3', 'Two')];
    const { harness, el, grid } = await openDrawer(
      '/inbox?missing=language',
      items,
    );
    await saveLanguage(harness);
    http.expectNone(isList);
    expect(await grid.getRows()).toHaveLength(2);

    button(drawer(), 'Close')!.click();
    await settle(harness.fixture);
    http
      .expectOne(isList)
      .flush(page([items[1]], { 'needs-tags': 1 }, { language: 1 }));
    await settle(harness.fixture);
    expect(await grid.getRows()).toHaveLength(1);
    expect(segmentTexts(el)).toEqual(['All 1', 'Ready 0', 'Needs tags 1']);
    missingButton(el).click();
    await settle(harness.fixture);
    expect(menuItems()[7].textContent?.replace(/\s+/g, ' ').trim()).toBe(
      'Language 1',
    );
  });

  it('S8.3.2: stays current without a filter', async () => {
    const items = [lacking('a.mp3', 'One'), lacking('b.mp3', 'Two')];
    const { harness, el } = await openDrawer('/inbox', items);
    await saveLanguage(harness);
    const fixed = file('a.mp3', { title: 'One' });
    http.expectOne(isList).flush(page([fixed, items[1]]));
    await settle(harness.fixture);
    expect(chips(el.querySelector('rnf-grid')!)).toEqual(['Language']);
    expect(el.querySelector('rnf-grid')!.textContent).toContain('Ready');
  });

  it('S8.4.3: promote', async () => {
    const { harness, el, grid } = await open();
    (TestBed.inject(LiveState).status as WritableSignal<unknown>).set({
      capabilities: { library_mutation: { available: true } },
    });
    const navigate = vi
      .spyOn(TestBed.inject(Router), 'navigate')
      .mockResolvedValue(true);
    const rows = await grid.getRows();
    await rows[0].toggleCheckbox();
    await rows[1].toggleCheckbox();
    await settle(harness.fixture);

    const actions = Array.from(el.querySelectorAll('rnf-toolbar button')).map(
      (b) => b.textContent!.trim(),
    );
    expect(actions.indexOf('Promote 2')).toBeGreaterThan(-1);
    expect(actions.indexOf('Promote 2')).toBeLessThan(
      actions.indexOf('Discard 2'),
    );
    const promote = button(el, 'Promote 2')!;
    expect(promote.getAttribute('data-variant')).toBe('primary');
    expect(promote.getAttribute('aria-disabled')).not.toBe('true');
    promote.click();
    await settle(harness.fixture);
    expect(navigate).toHaveBeenCalledWith(['/inbox/promote']);
  });

  const allowMutation = () =>
    (TestBed.inject(LiveState).status as WritableSignal<unknown>).set({
      capabilities: { library_mutation: { available: true } },
    });

  const describedBy = (element: Element) =>
    (element.getAttribute('aria-describedby') ?? '')
      .split(' ')
      .map((id) => document.getElementById(id)?.textContent ?? '')
      .join(' ')
      .trim();

  it('S8.1.5: actions', async () => {
    setWidth(1280);
    allowMutation();
    const items = [
      file('r.mp3', { title: 'Ready one' }),
      lacking('n.mp3', 'Needs'),
      file('u.mp3', {
        error: 'Not an audio file',
        check: { state: 'unreadable', missing: [], leftovers: [] },
      }),
    ];
    const { harness, el, grid } = await open('/inbox', items);
    const panel = () => el.querySelector('app-details-panel')!;
    const show = async (index: number) => {
      await (await grid.getRows())[index].clickCell(1);
      await settle(harness.fixture);
      await answerFiles(harness, items);
    };
    const action = (label: string) => button(panel(), label)!;
    const disabled = (label: string) =>
      action(label).getAttribute('aria-disabled') === 'true';

    await show(0);
    expect(
      Array.from(panel().querySelectorAll('button')).map((b) =>
        b.textContent!.trim(),
      ),
    ).toEqual(['Play', 'Edit', 'Promote', 'Parse tags']);
    expect(button(panel(), 'Discard')).toBeUndefined();

    await (await grid.getRows())[1].toggleCheckbox();
    await settle(harness.fixture);
    const navigate = vi
      .spyOn(TestBed.inject(Router), 'navigate')
      .mockResolvedValue(true);
    action('Promote').click();
    await settle(harness.fixture);
    expect(TestBed.inject(Promotion).paths()).toEqual(['r.mp3']);
    expect(navigate).toHaveBeenLastCalledWith(['/inbox/promote']);
    action('Parse tags').click();
    await settle(harness.fixture);
    expect(TestBed.inject(Promotion).paths()).toEqual(['r.mp3']);
    expect(navigate).toHaveBeenLastCalledWith(['/inbox/parse']);

    await show(1);
    expect(disabled('Promote')).toBe(true);
    expect(describedBy(action('Promote'))).toBe('Add the missing tags first');
    expect(disabled('Parse tags')).toBe(false);

    await show(2);
    for (const label of ['Promote', 'Parse tags']) {
      expect(disabled(label)).toBe(true);
      expect(describedBy(action(label))).toBe('The file cannot be read');
    }
  });

  it('S8.1.5: stays current', async () => {
    allowMutation();
    const items = [lacking('a.mp3', 'One')];
    const { harness, el } = await openDrawer('/inbox', items);
    const panel = () => el.querySelector('app-details-panel')!;
    const card = () => panel().querySelector('[data-testid=problem]');
    expect(card()?.textContent).toContain('Missing tags');

    await saveLanguage(harness);
    const fixed = file('a.mp3', { title: 'One' });
    http.expectOne(isList).flush(page([fixed]));
    await settle(harness.fixture);
    await answerFiles(harness, [fixed]);
    expect(card()).toBeNull();
    expect(panel().textContent).toContain('Ready');
    expect(button(panel(), 'Promote')!.getAttribute('aria-disabled')).not.toBe(
      'true',
    );
  });
});
