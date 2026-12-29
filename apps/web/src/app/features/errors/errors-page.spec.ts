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
  provideCommandRegistry,
  provideRnForgeCoreConfig,
} from '@rn-forge/ng/core';
import { provideRnfToasts, RnfToasts } from '@rn-forge/ng-tailwind';
import { GridHarness } from '@rn-forge/ng-tailwind/testing';
import { injectInvalidation } from '@rn-forge/ng/core';
import type {
  AcceptIn,
  ErrorOut,
  ErrorSummaryOut,
  TrackCheckOut,
} from '../../api/client';
import { provideApiClient } from '../../core/api-client';
import type { JobFrame, StatusFrame } from '../../core/live/frames';
import type { ApolloKey } from '../../core/live/invalidation-keys';
import { LiveState } from '../../core/live/live-state';
import { trackEditorProviders } from '../../domain/media-editor/track-editor-providers';
import { UNDO_ADAPTER, UndoAdapter } from '../../domain/dry-run/dry-run-flow';
import { problems, provideCheckedDetails } from './errors-details';
import { ErrorsPage } from './errors-page';

const check = (extra: Partial<TrackCheckOut> = {}): TrackCheckOut => ({
  ok: false,
  failedChecks: ['tag_check'],
  error: null,
  missing: [],
  inconsistent: {},
  leftovers: [],
  expectedPath: null,
  ...extra,
});

const e1: ErrorOut = {
  track: { id: 1, path: '/m/1.flac', title: 'One', album: 'First' },
  check: check({
    missing: ['genres', 'language'],
    inconsistent: { album: ['First', 'Frist'] },
    expectedPath: '/m/Pop/A/First/One.flac',
  }),
  rules: ['missing-tags', 'path-mismatch'],
};
const e2: ErrorOut = {
  track: { id: 2, path: '/m/2.flac', title: 'Two' },
  check: check({ failedChecks: ['file_missing'] }),
  rules: ['file-missing'],
};
const e3: ErrorOut = {
  track: { id: 3, path: '/m/3.flac', title: 'Three' },
  check: check({ failedChecks: ['tag_check', 'audio_probe'] }),
  rules: ['unreadable', 'audio'],
};

const summary: ErrorSummaryOut = {
  total: 3,
  checked: 1200,
  stale: 2,
  checkedAt: new Date(Date.now() - 2 * 3600 * 1000).toISOString(),
  rules: {
    'missing-tags': 1,
    'path-mismatch': 1,
    unreadable: 1,
    'file-missing': 1,
    audio: 1,
  },
};

const isList = (r: { method: string; url: string }) =>
  r.method === 'GET' && /\/v1\/errors(\?|$)/.test(r.url);
const isSummary = (r: { url: string }) => r.url.endsWith('/v1/errors/summary');

const live = {
  status: signal<StatusFrame | null>({
    worker: { state: 'running', held: 0 },
    capabilities: { library_mutation: { available: true, reason: null } },
  }),
  lastFrames: signal(new Map()),
  jobs: signal(new Map<string, JobFrame>()),
};

const running: JobFrame = {
  id: 'j9',
  type: 'check',
  state: 'running',
  progress: 40,
  progressNote: 'Checking 4 of 10',
  error: null,
  createdAt: '2026-12-29T00:00:00Z',
  startedAt: '2026-12-29T00:00:00Z',
  finishedAt: null,
};

const undoAdapter = {
  preview: vi.fn<UndoAdapter['preview']>(async () => ({
    token: 'u1',
    items: [
      {
        target: { kind: 'track', id: 1 },
        before: {},
        after: {},
        relocation: { from: '/m/new.flac', to: '/m/1.flac' },
      },
    ],
    refusals: [],
  })),
  apply: vi.fn<UndoAdapter['apply']>(async () => ({ batchId: 'b2' })),
};

const isRecheck = (r: { method: string; url: string }) =>
  r.method === 'POST' && r.url.endsWith('/v1/errors/recheck');

describe('errors page', () => {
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
    live.jobs.set(new Map());
    live.lastFrames.set(new Map());
    undoAdapter.preview.mockClear();
    undoAdapter.apply.mockClear();
    setWidth(1280);
    TestBed.configureTestingModule({
      providers: [
        provideRouter([
          {
            path: 'errors',
            component: ErrorsPage,
            providers: [...trackEditorProviders(), provideCheckedDetails()],
          },
        ]),
        provideHttpClient(),
        provideHttpClientTesting(),
        ...provideApiClient(),
        provideCommandRegistry({}),
        provideRnfToasts({ closeLabel: 'Dismiss' }),
        provideRnForgeCoreConfig({ appName: 'apollo' }),
        { provide: LiveState, useValue: live },
        { provide: UNDO_ADAPTER, useValue: undoAdapter },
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

  const page = (items: ErrorOut[]) => ({
    items,
    nextPageToken: null,
    totalSize: items.length,
  });

  const open = async (items = [e1, e2, e3], body = summary) => {
    const harness = await RouterTestingHarness.create();
    const el = harness.fixture.nativeElement as HTMLElement;
    el.style.cssText = 'height: 400px; display: block';
    await harness.navigateByUrl('/errors', ErrorsPage);
    await settle(harness.fixture);
    http.expectOne(isSummary).flush(body);
    http.expectOne(isList).flush(page(items));
    await settle(harness.fixture);
    const grid = await TestbedHarnessEnvironment.harnessForFixture(
      harness.fixture,
      GridHarness,
    );
    return { harness, el, grid };
  };

  /** Answers every pending track, check and field request. */
  const answerTrack = async (harness: RouterTestingHarness) => {
    await new Promise((r) => setTimeout(r, 200));
    await settle(harness.fixture);
    for (const req of http.match((r) => r.url.endsWith('/v1/tracks/1'))) {
      req.flush(e1.track);
    }
    for (const req of http.match((r) => r.url.endsWith('/v1/tracks/1/check'))) {
      req.flush(e1.check);
    }
    for (const req of http.match((r) => r.url.includes('/v1/fields'))) {
      req.flush({ items: [] });
    }
    await settle(harness.fixture);
  };

  const issues = (root: Element) =>
    Array.from(root.querySelectorAll('li')).map((li) => li.textContent?.trim());

  const expected = [
    'Missing Genre',
    'Missing Language',
    'Path disagrees: Album',
  ];

  const text = (el: Element | null) =>
    el?.textContent?.replace(/\s+/g, ' ').trim();

  it('S11.2.2: list', async () => {
    const { el, grid } = await open();
    expect(el.querySelector('h1')?.textContent?.trim()).toBe('Errors');
    expect((await grid.getHeaders()).map((h) => h.trim())).toEqual([
      'Title',
      'Album',
      'Format',
      'Path',
      'Failures',
    ]);
    const rows = await grid.getRows();
    const failures = await Promise.all(
      rows.map(async (row) => (await row.getCellTexts())[4]),
    );
    expect(failures[0]).toContain('Missing genres, language');
    expect(failures[0]).toContain('Path mismatch album');
    expect(failures[1]).toContain('File missing');
    expect(failures[2]).toContain('Tags unreadable');
    expect(failures[2]).toContain('Audio cannot be decoded');
  });

  it('S11.2.2: summary', async () => {
    const { harness, el } = await open();
    expect(text(el.querySelector('[data-testid=errors-summary]'))).toBe(
      '3 failing · 1,200 checked · 2 stale · last validated 2 h ago',
    );
    const segments = () =>
      Array.from(el.querySelectorAll('rnf-segmented-control label'));
    expect(segments().map(text)).toEqual([
      'All 3',
      'Missing tags 1',
      'Path mismatch 1',
      'Unreadable 1',
      'File missing 1',
      'Audio 1',
    ]);

    segments()[2].querySelector('input')!.click();
    await settle(harness.fixture);
    const narrowed = http.expectOne(isList);
    expect(
      new URL(narrowed.request.urlWithParams, 'http://x').searchParams.get(
        'rule',
      ),
    ).toBe('path-mismatch');
    expect(TestBed.inject(Router).url).toContain('rule=path-mismatch');
    narrowed.flush(page([]));
    await settle(harness.fixture);
    expect(text(el.querySelector('[data-testid=workspace-empty]'))).toBe(
      'No tracks match',
    );
    expect(el.querySelector('[data-testid=workspace-empty-hint]')).toBeNull();

    segments()[0].querySelector('input')!.click();
    await settle(harness.fixture);
    http.expectOne(isList).flush(page([e1]));
    await settle(harness.fixture);
    expect(TestBed.inject(Router).url).not.toContain('rule=');
  });

  it('S11.2.2: empty', async () => {
    const { el } = await open([], {
      total: 0,
      checked: 0,
      stale: 0,
      checkedAt: null,
      rules: {},
    });
    expect(text(el.querySelector('[data-testid=workspace-empty]'))).toBe(
      'No blocking errors',
    );
    expect(text(el.querySelector('[data-testid=workspace-empty-hint]'))).toBe(
      'Indexed tracks pass tag, file, and audio checks.',
    );
    expect(text(el.querySelector('[data-testid=errors-summary]'))).toBe(
      'Not yet checked. No validation sweep has run — start a scan to populate results.',
    );
  });

  it('S11.2.2: panel', async () => {
    const { harness, el, grid } = await open();
    await (await grid.getRows())[0].clickCell(1);
    await settle(harness.fixture);
    await answerTrack(harness);
    const panel = el.querySelector('app-details-panel')!;
    const cards = Array.from(panel.querySelectorAll('[data-testid=problem]'));
    const all = (root: Element, selector: string) =>
      Array.from(root.querySelectorAll(selector)).map(text);
    expect(all(panel, 'h3')).toEqual(['Missing tags', 'Path mismatch']);
    expect(all(cards[0], 'dt')).toEqual(['Genre', 'Language']);
    expect(all(cards[1], 'h4')).toEqual(['Album', 'File path']);
    expect(all(cards[1], 'dt')).toEqual([
      'From tags',
      'In path',
      'From tags',
      'Current',
    ]);
    expect(all(cards[1], 'dd')).toEqual([
      'First',
      'Frist',
      '/m/Pop/A/First/One.flac',
      '/m/1.flac',
    ]);
    expect(panel.querySelector('app-artwork')).toBeNull();
    expect(all(panel, 'dt')).not.toContain('Format');
  });

  it('S11.2.2: panel problems', () => {
    const titles = (extra: Partial<TrackCheckOut>) =>
      problems(check(extra), '/m/2.flac').map((p) => p.title);
    expect(titles({ failedChecks: ['file_missing'] })).toEqual([
      'File missing',
    ]);
    expect(titles({ failedChecks: ['tag_check', 'audio_probe'] })).toEqual([
      'Tags unreadable',
      'Audio',
    ]);
    expect(titles({ failedChecks: [], leftovers: ['TXXX:x'] })).toEqual([
      'Leftover tags',
    ]);
    expect(
      problems(check({ error: 'bad header' }), '/m/2.flac')[0].groups[0].facts,
    ).toEqual([{ key: 'error', label: 'Error', value: 'bad header' }]);
  });

  it('S11.2.2: checks tab', async () => {
    const { harness, grid } = await open();
    await (await grid.getRows())[0].doubleClickCell(1);
    await settle(harness.fixture);
    await answerTrack(harness);
    const drawer = document.body.querySelector('app-media-editor-panel')!;
    const tab = Array.from(
      drawer.querySelectorAll<HTMLButtonElement>('[role=tab]'),
    ).find((b) => b.textContent?.trim() === 'Checks')!;
    expect(tab.getAttribute('aria-disabled')).not.toBe('true');
    expect(tab.disabled).toBe(false);
    tab.click();
    await settle(harness.fixture);
    expect(drawer.textContent).toContain('Checking…');
    await answerTrack(harness);
    expect(issues(drawer)).toEqual(expected);
    expect(drawer.textContent).toContain('Check errors');
  });

  const button = (root: Element, label: string) =>
    Array.from(root.querySelectorAll('button')).find((b) => text(b) === label)!;

  const reason = (el: Element) =>
    (el.getAttribute('aria-describedby') ?? '')
      .split(' ')
      .map((id) => text(document.getElementById(id)))
      .join(' ');

  /** Clicks the button and answers the recheck it sends; returns the body. */
  const recheck = async (
    harness: RouterTestingHarness,
    el: Element,
    label: string,
  ) => {
    button(el, label).click();
    await settle(harness.fixture);
    const req = http.expectOne(isRecheck);
    req.flush({ jobId: 'j1' }, { status: 202, statusText: 'Accepted' });
    await settle(harness.fixture);
    return req.request.body;
  };

  it('S11.3.1: hero', async () => {
    const { harness, el } = await open();
    const navigate = vi
      .spyOn(TestBed.inject(Router), 'navigate')
      .mockResolvedValue(true);
    expect(await recheck(harness, el, 'Re-check stale')).toEqual({
      staleOnly: true,
    });
    const toast = TestBed.inject(RnfToasts).toasts()[0].options;
    expect(toast.message).toBe('Re-check queued');
    expect(toast.action?.label).toBe('View job');
    toast.action!.run();
    expect(navigate).toHaveBeenCalledWith(['/jobs', 'j1']);
    expect(await recheck(harness, el, 'Re-check all')).toEqual({});
  });

  it('S11.3.1: selection', async () => {
    const { harness, el, grid } = await open();
    const rows = await grid.getRows();
    await rows[0].toggleCheckbox();
    await rows[2].toggleCheckbox();
    await settle(harness.fixture);
    expect(await recheck(harness, el, 'Re-check 2')).toEqual({ ids: [1, 3] });
  });

  it('S11.3.1: progress', async () => {
    const { harness, el, grid } = await open();
    await (await grid.getRows())[0].toggleCheckbox();
    live.jobs.set(new Map([[running.id, running]]));
    await settle(harness.fixture);
    const progress = el.querySelector('app-job-progress')!;
    expect(progress.textContent).toContain('Checking 4 of 10');
    expect(progress.querySelector('a')?.getAttribute('href')).toBe('/jobs/j9');
    for (const label of ['Re-check stale', 'Re-check all', 'Re-check 1']) {
      const action = button(el, label);
      expect(action.getAttribute('aria-disabled')).toBe('true');
      expect(reason(action)).toContain('A re-check is already running');
      action.click();
    }
    await settle(harness.fixture);
    http.expectNone(isRecheck);

    live.jobs.set(new Map());
    TestBed.runInInjectionContext(() =>
      injectInvalidation<ApolloKey>(),
    ).invalidate('errors', 'tracks');
    await settle(harness.fixture);
    expect(el.querySelector('app-job-progress')).toBeNull();
    http.expectOne(isSummary).flush(summary);
    http.expectOne(isList).flush(page([e2]));
    await settle(harness.fixture);
    expect(button(el, 'Re-check all').getAttribute('aria-disabled')).not.toBe(
      'true',
    );
  });

  const isUrl = (end: string) => (r: { url: string }) => r.url.endsWith(end);

  /** Answers a dry run of the proposed changes. */
  const accept = async (harness: RouterTestingHarness) => {
    await settle(harness.fixture);
    const req = http.expectOne(isUrl('/v1/proposals/accept'));
    const items = (req.request.body as AcceptIn).items;
    req.flush({
      planToken: 'p1',
      affected: items.length,
      truncated: false,
      refusals: [],
      items: items.map(({ target, changes }) => ({
        id: Number(target.split(':')[1]),
        path: '/m/x.flac',
        before: { album: 'Frist' },
        after: changes,
        relocation: null,
      })),
    });
    await settle(harness.fixture);
    return items;
  };

  const dialogButton = (label: string) => button(document.body, label);

  it('S11.4.1: errors', async () => {
    const { harness, el, grid } = await open();
    const rows = await grid.getRows();
    await rows[0].toggleCheckbox();
    await rows[2].toggleCheckbox();
    await settle(harness.fixture);
    button(el, 'Update tags from path 2').click();
    await settle(harness.fixture);
    const proposals = http.expectOne(isUrl('/v1/proposals'));
    expect(proposals.request.body).toEqual({
      targets: ['track:1', 'track:3'],
      sources: ['path'],
    });
    proposals.flush({
      pattern: null,
      patterns: [],
      items: [1, 3].map((id) => ({
        target: `track:${id}`,
        source: 'path',
        path: '/m/x.flac',
        error: null,
        fields: [
          {
            field: 'album',
            current: 'Frist',
            proposed: 'First',
            confidence: 'high',
          },
        ],
      })),
    });
    await settle(harness.fixture);
    for (const id of [1, 3]) {
      http
        .expectOne(isUrl(`/v1/tracks/${id}/check`))
        .flush(check({ inconsistent: { album: ['First', 'Frist'] } }));
    }
    expect(await accept(harness)).toHaveLength(2);
    dialogButton('Select all').click();
    await settle(harness.fixture);
    dialogButton('Apply').click();
    expect(await accept(harness)).toHaveLength(2);
    const apply = http.expectOne(isUrl('/v1/proposals/accept'));
    expect(apply.request.body).toMatchObject({
      dryRun: false,
      planToken: 'p1',
    });
    apply.flush({ jobId: 'j1' }, { status: 202, statusText: 'Accepted' });
    await settle(harness.fixture);
    expect(document.body.querySelector('app-job-dialog')).toBeTruthy();
    dialogButton('Close').click();
  });

  it('S11.4.1: locked', async () => {
    const many = Array.from({ length: 201 }, (_, i) => ({
      ...e1,
      track: { id: i + 1, path: `/m/${i + 1}.flac`, title: `T${i + 1}` },
    }));
    const { harness, el, grid } = await open(many);
    el.querySelector<HTMLElement>(
      '[aria-label="Select all loaded rows"]',
    )!.click();
    await settle(harness.fixture);
    const action = button(el, 'Update tags from path 201');
    expect(action.getAttribute('aria-disabled')).toBe('true');
    expect(reason(action)).toContain('Select at most 200 tracks');

    const status = live.status();
    live.status.set({
      worker: { state: 'running', held: 0 },
      capabilities: {
        library_mutation: { available: false, reason: 'Library is locked' },
      },
    });
    try {
      el.querySelector<HTMLElement>(
        '[aria-label="Select all loaded rows"]',
      )!.click();
      await settle(harness.fixture);
      await (await grid.getRows())[0].toggleCheckbox();
      await settle(harness.fixture);
      const locked = button(el, 'Update tags from path 1');
      expect(locked.getAttribute('aria-disabled')).toBe('true');
      expect(reason(locked)).toContain('Library is locked');
      locked.click();
      await settle(harness.fixture);
      http.expectNone(isUrl('/v1/proposals'));
    } finally {
      live.status.set(status);
    }
  });

  /** Selects rows 1 and 3, asks to relocate them and answers the plan. */
  const relocate = async (moves = [1], refused = [3]) => {
    const opened = await open();
    const { harness, el, grid } = opened;
    const rows = await grid.getRows();
    await rows[0].toggleCheckbox();
    await rows[2].toggleCheckbox();
    await settle(harness.fixture);
    button(el, 'Relocate 2').click();
    await settle(harness.fixture);
    const req = http.expectOne(isUrl('/v1/relocate/plan'));
    expect(req.request.body).toEqual({ ids: [1, 3] });
    req.flush({
      planToken: 'p1',
      affected: moves.length,
      truncated: false,
      items: moves.map((id) => ({
        id,
        path: `/m/${id}.flac`,
        before: {},
        after: {},
        relocation: { from: `/m/${id}.flac`, to: '/m/new.flac' },
      })),
      refusals: refused.map((id) => ({
        id,
        code: 'destination-exists',
        message: 'A file is already there',
      })),
    });
    await settle(harness.fixture);
    return opened;
  };

  const applyRelocation = async (harness: RouterTestingHarness) => {
    dialogButton('Apply').click();
    await settle(harness.fixture);
    const req = http.expectOne(isUrl('/v1/relocate/apply'));
    req.flush({ jobId: 'j1' }, { status: 202, statusText: 'Accepted' });
    await settle(harness.fixture);
    return req.request.body;
  };

  it('S11.5.3: errors', async () => {
    const { harness } = await relocate();
    const dialog = document.body.querySelector('app-dry-run-dialog')!;
    const cells = Array.from(dialog.querySelectorAll('tbody td')).map(text);
    expect(cells.slice(1)).toEqual(['File', '/m/1.flac', '/m/new.flac']);
    expect(text(dialog.querySelector('section h3'))).toBe('destination-exists');
    expect(text(dialog.querySelector('section li'))).toContain(
      'A file is already there',
    );
    expect(await applyRelocation(harness)).toEqual({
      ids: [1, 3],
      planToken: 'p1',
    });
    expect(document.body.querySelector('app-job-dialog')).toBeTruthy();
    dialogButton('Close').click();
  });

  it('S11.5.3: nothing', async () => {
    const { harness } = await relocate([], []);
    const dialog = document.body.querySelector('app-dry-run-dialog')!;
    expect(dialog.textContent).toContain('Nothing to change');
    expect(button(dialog, 'Apply')).toBeUndefined();
    button(dialog, 'Close').click();
    await settle(harness.fixture);
    http.expectNone(isUrl('/v1/relocate/apply'));
  });

  it('S11.5.3: undo', async () => {
    const { harness } = await relocate();
    await applyRelocation(harness);
    dialogButton('Close').click();
    await settle(harness.fixture);
    http.expectNone(isUrl('/v1/jobs/j1'));
    const frame: JobFrame = {
      ...running,
      id: 'j1',
      type: 'relocate',
      state: 'succeeded',
    };
    live.lastFrames.set(new Map([[frame.id, frame]]));
    await settle(harness.fixture);
    http.expectOne(isUrl('/v1/jobs/j1')).flush({
      ...frame,
      result: {
        batchId: 'b1',
        changed: 1,
        failed: [{ id: 3, reason: 'A file is already there' }],
        musicUpdated: 0,
        musicFailed: 1,
      },
    });
    await settle(harness.fixture);
    const toast = TestBed.inject(RnfToasts).toasts().slice(-1)[0].options;
    expect(toast.message).toBe(
      'Moved 1 file · 1 failed · Music.app not updated for 1',
    );
    expect(toast.action?.label).toBe('Undo');
    // A later frame change neither asks for the job again nor repeats the toast.
    live.lastFrames.set(new Map([[frame.id, { ...frame }]]));
    await settle(harness.fixture);
    http.expectNone(isUrl('/v1/jobs/j1'));
    toast.action!.run();
    await settle(harness.fixture);
    expect(undoAdapter.preview).toHaveBeenCalledWith('b1');
    dialogButton('Apply').click();
    await settle(harness.fixture);
    expect(undoAdapter.apply).toHaveBeenCalledWith('u1');
  });

  it('S11.5.3: locked', async () => {
    const status = live.status();
    live.status.set({
      worker: { state: 'running', held: 0 },
      capabilities: {
        library_mutation: { available: false, reason: 'Library is locked' },
      },
    });
    try {
      const { harness, el, grid } = await open();
      await (await grid.getRows())[0].toggleCheckbox();
      await settle(harness.fixture);
      const bulk = button(el, 'Relocate 1');
      expect(bulk.getAttribute('aria-disabled')).toBe('true');
      expect(reason(bulk)).toContain('Library is locked');
      bulk.click();
      await settle(harness.fixture);
      http.expectNone(isUrl('/v1/relocate/plan'));

      await (await grid.getRows())[0].doubleClickCell(1);
      await settle(harness.fixture);
      await answerTrack(harness);
      const drawer = document.body.querySelector('app-media-editor-panel')!;
      Array.from(drawer.querySelectorAll<HTMLButtonElement>('[role=tab]'))
        .find((b) => text(b) === 'Checks')!
        .click();
      await settle(harness.fixture);
      await answerTrack(harness);
      const single = button(drawer, 'Relocate file');
      expect(single.getAttribute('aria-disabled')).toBe('true');
      expect(reason(single)).toContain('Library is locked');
    } finally {
      live.status.set(status);
    }
  });

  const languageField = {
    name: 'language',
    label: 'Language',
    kind: 'text',
    group: 'classification',
  };

  const drawer = () =>
    document.body.querySelector<HTMLElement>('app-media-editor-panel')!;

  const field = (label: string) =>
    Array.from(drawer().querySelectorAll('rnf-field'))
      .find((f) => f.querySelector('label')?.textContent?.trim() === label)!
      .querySelector('input')!;

  const type = async (
    harness: RouterTestingHarness,
    input: HTMLInputElement,
    value: string,
  ) => {
    input.value = value;
    input.dispatchEvent(new Event('input'));
    await settle(harness.fixture);
  };

  /** Answers every pending track, check and field request for one item. */
  const answerItem = async (harness: RouterTestingHarness, item: ErrorOut) => {
    await new Promise((r) => setTimeout(r, 200));
    await settle(harness.fixture);
    const id = item.track.id;
    for (const req of http.match((r) => r.url.endsWith(`/v1/tracks/${id}`))) {
      req.flush(item.track);
    }
    for (const req of http.match((r) =>
      r.url.endsWith(`/v1/tracks/${id}/check`),
    )) {
      req.flush(item.check);
    }
    for (const req of http.match((r) => r.url.includes('/v1/fields'))) {
      req.flush({ items: [languageField] });
    }
    await settle(harness.fixture);
  };

  const errorsVersion = () =>
    TestBed.runInInjectionContext(() =>
      injectInvalidation<ApolloKey>(),
    ).version('errors');

  /** Opens row 0 in the drawer, sets its language and applies the save. */
  const edit = async (label: string) => {
    const opened = await open();
    const { harness, grid } = opened;
    await (await grid.getRows())[0].doubleClickCell(1);
    await settle(harness.fixture);
    await answerItem(harness, e1);
    await type(harness, field('Language'), 'eng');
    const before = errorsVersion();
    button(drawer(), label).click();
    await settle(harness.fixture);
    const patch = (r: { method: string; url: string }) =>
      r.method === 'PATCH' && r.url.endsWith('/v1/tracks/1');
    http.expectOne(patch).flush({
      planToken: 'tok',
      items: [
        {
          id: 1,
          path: '/m/1.flac',
          before: {},
          after: { language: 'eng' },
          relocation: null,
        },
      ],
      affected: 1,
      refusals: [],
      truncated: false,
    });
    await settle(harness.fixture);
    dialogButton('Apply').click();
    await settle(harness.fixture);
    http.expectOne(patch).flush({ batchId: 'b1', track: e1.track });
    await settle(harness.fixture);
    return { ...opened, before };
  };

  it('S11.3.2: list follows', async () => {
    const { harness, grid, before } = await edit('Save');
    http.expectOne(isSummary).flush(summary);
    http.expectOne(isList).flush(page([e2, e3]));
    await settle(harness.fixture);
    expect(await grid.getRows()).toHaveLength(2);
    expect(errorsVersion()).toBeGreaterThan(before);
  });

  it('S11.3.2: save and next', async () => {
    const { harness, before } = await edit('Save and next');
    for (const req of http.match(isSummary)) req.flush(summary);
    for (const req of http.match(isList)) req.flush(page([e2, e3]));
    await settle(harness.fixture);
    await answerItem(harness, e2);
    expect(drawer().querySelector('h2')?.textContent?.trim()).toBe('Two');
    expect(errorsVersion()).toBeGreaterThan(before);

    button(drawer(), 'Next').click();
    await settle(harness.fixture);
    await answerItem(harness, e3);
    const next = button(drawer(), 'Save and next');
    expect(next.getAttribute('aria-disabled')).toBe('true');
    expect(reason(next)).toContain('This is the last item');
  });
});
