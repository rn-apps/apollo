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
import { provideRnfToasts } from '@rn-forge/ng-tailwind';
import { GridHarness } from '@rn-forge/ng-tailwind/testing';
import type { InboxFileOut, PromoteItemOut } from '../../api/client';
import { provideApiClient } from '../../core/api-client';
import type { JobFrame, StatusFrame } from '../../core/live/frames';
import { LiveState } from '../../core/live/live-state';
import { UNDO_ADAPTER } from '../../domain/dry-run/dry-run-flow';
import { inboxEditorProviders } from '../../domain/media-editor/inbox-editor-providers';
import { FakeUndoAdapter } from '../../domain/testing/fake-undo-adapter';
import { buildTrail } from '../../shell/breadcrumbs';
import { InboxPage } from './inbox-page';
import { PromotePage } from './promote-page';
import { Promotion } from './promotion';

const file = (path: string): InboxFileOut => ({
  path,
  name: path.slice(path.lastIndexOf('/') + 1),
  title: null,
  filesize: 1,
  mtime: 1,
  check: { state: 'ready', missing: [], leftovers: [] },
});

const ready = (path: string): PromoteItemOut => ({
  target: `inbox:${path}`,
  path,
  state: 'ready',
  destination: `Artist/Album/${path}`,
  reasons: [],
});

const blocked = (
  path: string,
  reasons: PromoteItemOut['reasons'],
): PromoteItemOut => ({
  target: `inbox:${path}`,
  path,
  state: 'blocked',
  destination: null,
  reasons,
});

const reason = (
  code: PromoteItemOut['reasons'][number]['code'],
  field: PromoteItemOut['reasons'][number]['field'] = null,
) => ({ code, field, message: code });

const readyItems = [1, 2, 3, 4, 5].map((n) => ready(`r${n}.mp3`));
const blockedItems = [
  blocked('new/b1.mp3', [
    reason('missing-tag', 'language'),
    reason('missing-tag', 'genres'),
  ]),
  blocked('b2.mp3', [reason('unreadable')]),
  blocked('b3.mp3', [reason('destination-exists')]),
];
const all = [...readyItems, ...blockedItems];
const paths = all.map((i) => i.path);

const plan = (items: PromoteItemOut[], planToken = 't1') => ({
  items,
  ready: items.filter((i) => i.state === 'ready').length,
  blocked: items.filter((i) => i.state === 'blocked').length,
  planToken,
});

const listPage = (names: string[]) => ({
  items: names.map(file),
  nextPageToken: null,
  totalSize: names.length,
  states: {},
  missing: {},
});

const isList = (r: { method: string; url: string }) =>
  r.method === 'GET' && /\/v1\/inbox(\?|$)/.test(r.url);
const isPromote = (r: { url: string }) => r.url.endsWith('/v1/inbox/promote');

describe('promote page', () => {
  let http: HttpTestingController;
  let undo: FakeUndoAdapter;
  let frames: WritableSignal<ReadonlyMap<string, JobFrame>>;
  let status: WritableSignal<StatusFrame | null>;

  beforeAll(() => {
    HTMLElement.prototype.scrollTo ??= () => undefined;
  });

  beforeEach(async () => {
    localStorage.clear();
    undo = new FakeUndoAdapter({ items: [], refusals: [], token: 'u1' });
    frames = signal(new Map());
    status = signal(null);
    TestBed.configureTestingModule({
      providers: [
        provideRouter([
          {
            path: 'inbox',
            component: InboxPage,
            providers: inboxEditorProviders(),
          },
          {
            path: 'inbox/promote',
            component: PromotePage,
            providers: inboxEditorProviders(),
          },
        ]),
        provideHttpClient(),
        provideHttpClientTesting(),
        ...provideApiClient(),
        provideCommandRegistry({}),
        provideRnfToasts({ closeLabel: 'Dismiss' }),
        provideRnForgeCoreConfig({ appName: 'apollo' }),
        { provide: UNDO_ADAPTER, useValue: undo },
        {
          provide: LiveState,
          useValue: { status, lastFrames: frames },
        },
      ],
    });
    await TestBed.inject(ApplicationInitStatus).donePromise;
    http = TestBed.inject(HttpTestingController);
  });

  const settle = async (fixture: ComponentFixture<unknown>) => {
    for (let i = 0; i < 4; i++) {
      fixture.detectChanges();
      await fixture.whenStable();
    }
    await new Promise((r) => setTimeout(r));
    fixture.detectChanges();
  };

  /** Answers the pending dry run and the titles' list. */
  const answerPlan = async (
    harness: RouterTestingHarness,
    items = all,
    token = 't1',
  ) => {
    const req = http.expectOne(isPromote);
    req.flush(plan(items, token));
    for (const list of http.match(isList)) {
      list.flush(listPage(items.map((i) => i.path)));
    }
    await settle(harness.fixture);
    return req;
  };

  const open = async (selected: string[] = paths, items = all) => {
    TestBed.inject(Promotion).paths.set(selected);
    const harness = await RouterTestingHarness.create();
    const el = harness.fixture.nativeElement as HTMLElement;
    el.style.cssText = 'height: 400px; display: block';
    await harness.navigateByUrl('/inbox/promote', PromotePage);
    await settle(harness.fixture);
    const req = selected.length ? await answerPlan(harness, items) : null;
    return { harness, el, req };
  };

  const button = (root: ParentNode, label: string) =>
    Array.from(root.querySelectorAll('button')).find(
      (b) => b.textContent?.trim() === label,
    );

  const text = (node: Element | null | undefined) =>
    node?.textContent?.replace(/\s+/g, ' ').trim();

  const section = (el: HTMLElement, name: 'ready' | 'blocked') =>
    el.querySelector<HTMLElement>(`[data-testid=${name}]`);

  const rows = (el: HTMLElement, name: 'ready' | 'blocked') =>
    Array.from(section(el, name)?.querySelectorAll('tbody tr') ?? []);

  const cell = (row: Element, id: string) =>
    text(row.querySelector(`[data-testid=${id}]`));

  const promoteButton = (el: HTMLElement) =>
    el.querySelector<HTMLButtonElement>('[data-testid=promote]')!;

  const apply = async (
    harness: RouterTestingHarness,
    el: HTMLElement,
    jobId = 'j1',
  ) => {
    promoteButton(el).click();
    await settle(harness.fixture);
    const req = http.expectOne(isPromote);
    req.flush({ jobId }, { status: 202, statusText: 'Accepted' });
    await settle(harness.fixture);
    return req;
  };

  it('S8.4.3: two groups', async () => {
    const { el, req } = await open();
    expect(req!.request.body).toEqual({ paths, dryRun: true });
    expect(text(el.querySelector('h1'))).toBe('Promote to library');
    expect(text(section(el, 'ready')!.querySelector('h2'))).toBe('Ready (5)');
    expect(text(section(el, 'blocked')!.querySelector('h2'))).toBe(
      'Blocked (3)',
    );
    const good = rows(el, 'ready')[0];
    expect(cell(good, 'state')).toBe('Ready');
    expect(cell(good, 'file')).toBe('r1.mp3');
    expect(cell(good, 'destination')).toBe('Artist/Album/r1.mp3');
    const bad = rows(el, 'blocked');
    expect(bad.map((r) => cell(r, 'state'))).toEqual([
      'Blocked',
      'Blocked',
      'Blocked',
    ]);
    expect(bad.map((r) => cell(r, 'why'))).toEqual([
      'Needs language and genres',
      'Cannot be read',
      'Already in the library',
    ]);
    expect(cell(bad[0], 'file')).toBe('b1.mp3');
    expect(section(el, 'blocked')!.textContent).not.toContain('new/b1.mp3');
    expect(section(el, 'blocked')!.textContent).not.toContain('Artist/');
    expect(
      buildTrail(new URL('/inbox/promote', 'http://apollo.local')),
    ).toEqual([{ label: 'Inbox', href: '/inbox' }, { label: 'Promote' }]);
  });

  it('S8.4.3: ready go through', async () => {
    const { harness, el } = await open();
    expect(text(promoteButton(el))).toBe('Promote 5 of 8');
    const req = await apply(harness, el);
    expect(req.request.body).toEqual({
      paths,
      dryRun: false,
      planToken: 't1',
      addToMusic: false,
    });
  });

  it('S8.4.3: ready go through, all or none', async () => {
    const { harness, el } = await open(['r1.mp3'], [readyItems[0]]);
    expect(text(promoteButton(el))).toBe('Promote 1');
    expect(section(el, 'blocked')).toBeNull();

    TestBed.inject(Invalidation).invalidate('inbox');
    await settle(harness.fixture);
    await answerPlan(harness, [blockedItems[1]]);
    expect(section(el, 'ready')).toBeNull();
    const disabled = promoteButton(el);
    expect(disabled.getAttribute('aria-disabled')).toBe('true');
    const described = (disabled.getAttribute('aria-describedby') ?? '')
      .split(' ')
      .map((id) => document.getElementById(id)?.textContent);
    expect(described.join(' ')).toContain('No file is ready');
    disabled.click();
    await settle(harness.fixture);
    http.expectNone(isPromote);
  });

  it('S8.4.3: fix in place', async () => {
    const { harness, el } = await open();
    button(section(el, 'blocked')!, 'b1.mp3')!.click();
    await settle(harness.fixture);
    expect(
      document.body.querySelector('app-media-editor-panel'),
    ).not.toBeNull();
    expect(decodeURIComponent(TestBed.inject(Router).url)).toContain(
      'item=inbox:new/b1.mp3',
    );

    TestBed.inject(Invalidation).invalidate('inbox');
    await settle(harness.fixture);
    await answerPlan(harness, [
      ...readyItems,
      ready('new/b1.mp3'),
      ...blockedItems.slice(1),
    ]);
    expect(rows(el, 'ready').map((r) => cell(r, 'file'))).toContain('b1.mp3');
    expect(rows(el, 'blocked')).toHaveLength(2);
    expect(text(promoteButton(el))).toBe('Promote 6 of 8');
  });

  it('S8.4.3: outcome', async () => {
    const { harness, el } = await open();
    await apply(harness, el);
    expect(el.querySelector('app-job-progress')).not.toBeNull();
    expect(promoteButton(el)).toBeNull();

    frames.set(
      new Map([
        [
          'j1',
          {
            id: 'j1',
            type: 'inbox_promote',
            state: 'succeeded',
            progress: 100,
            progressNote: null,
            error: null,
          } as JobFrame,
        ],
      ]),
    );
    // The job's end also invalidates the inbox; the plan is not asked again.
    TestBed.inject(Invalidation).invalidate('inbox');
    await settle(harness.fixture);
    http.expectNone(isPromote);
    http
      .expectOne((r) => r.url.endsWith('/v1/jobs/j1'))
      .flush({
        id: 'j1',
        result: {
          batchId: 'b1',
          promoted: 4,
          failed: [{ path: 'r5.mp3', reason: 'disk full' }],
        },
      });
    await settle(harness.fixture);
    const outcome = el.querySelector('[data-testid=outcome]')!;
    expect(outcome.textContent).toContain('Promoted 4 files');
    expect(outcome.textContent).toContain('r5.mp3');
    expect(outcome.textContent).toContain('disk full');

    button(el, 'Undo')!.click();
    await settle(harness.fixture);
    expect(undo.calls).toEqual([{ op: 'preview', arg: 'b1' }]);
    button(
      document.body.querySelector('app-dry-run-dialog')!,
      'Close',
    )!.click();
    await settle(harness.fixture);

    const left = ['r5.mp3', 'new/b1.mp3', 'b2.mp3', 'b3.mp3'];
    Array.from(el.querySelectorAll('a'))
      .find((a) => a.textContent?.trim() === 'Back to inbox')!
      .click();
    await settle(harness.fixture);
    expect(TestBed.inject(Router).url).toBe('/inbox');
    http.expectOne(isList).flush(listPage([...left, 'other.mp3']));
    await settle(harness.fixture);
    const grid = await TestbedHarnessEnvironment.harnessForFixture(
      harness.fixture,
      GridHarness,
    );
    expect(await grid.getRows()).toHaveLength(5);
    expect(el.querySelector('rnf-toolbar')?.textContent).toContain(
      '4 selected',
    );
    expect(TestBed.inject(Promotion).paths()).toEqual([]);
  });

  it('S8.4.3: stale', async () => {
    const { harness, el } = await open();
    promoteButton(el).click();
    await settle(harness.fixture);
    http.expectOne(isPromote).flush(
      { type: '/problems/plan-stale', title: 'Conflict', status: 409 },
      {
        status: 409,
        statusText: 'Conflict',
        headers: { 'Content-Type': 'application/problem+json' },
      },
    );
    await settle(harness.fixture);
    await answerPlan(harness, readyItems.slice(0, 2), 't2');
    expect(el.textContent).toContain('The files changed. Review the new plan.');
    expect(text(promoteButton(el))).toBe('Promote 2');
    const req = await apply(harness, el);
    expect(req.request.body.planToken).toBe('t2');
  });

  it('S8.4.3: no sideways scroll', async () => {
    const { el } = await open();
    const bad = rows(el, 'blocked')[0];
    expect(
      Array.from(bad.querySelectorAll('td')).map((td) =>
        td.getAttribute('data-testid'),
      ),
    ).toEqual(['state', 'why', 'file']);
    const long = [
      ...Array.from(el.querySelectorAll('[data-testid=destination]')),
      ...Array.from(el.querySelectorAll('[data-testid=why]')),
      ...Array.from(el.querySelectorAll('[data-testid=file]')),
    ];
    for (const node of long) {
      expect(node.className).toMatch(/break-words|wrap-anywhere/);
    }
    const page = el.querySelector('app-promote-page') ?? el;
    expect(
      page.querySelector(
        '.overflow-x-auto, .whitespace-nowrap, [class*="overflow-x-auto"]',
      ),
    ).toBeNull();
  });

  const musicStatus = (available: boolean, why: string | null = null) =>
    status.set({
      worker: { state: 'running', held: 0 },
      capabilities: { music_app: { available, reason: why } },
    });

  const option = (el: HTMLElement) =>
    el.querySelector<HTMLInputElement>('[data-testid=add-to-music]')!;

  it('S8.4.4: option', async () => {
    musicStatus(true);
    const { harness, el } = await open();
    expect(option(el).checked).toBe(true);
    expect(option(el).disabled).toBe(false);
    expect(text(option(el).closest('label'))).toBe('Add to Music.app');
    const req = await apply(harness, el);
    expect(req.request.body.addToMusic).toBe(true);
    expect(option(el)).toBeNull();
  });

  it('S8.4.4: option, unchecked', async () => {
    musicStatus(true);
    const { harness, el } = await open();
    option(el).click();
    await settle(harness.fixture);
    http.expectNone(isPromote);
    expect(option(el).checked).toBe(false);
    const req = await apply(harness, el);
    expect(req.request.body.addToMusic).toBe(false);
  });

  it('S8.4.4: option, capability off', async () => {
    musicStatus(false, 'osascript is unavailable');
    const { harness, el } = await open();
    expect(option(el).checked).toBe(false);
    expect(option(el).disabled).toBe(true);
    const id = option(el).getAttribute('aria-describedby')!;
    expect(text(el.querySelector(`#${id}`))).toBe('osascript is unavailable');
    const req = await apply(harness, el);
    expect(req.request.body.addToMusic).toBe(false);
  });

  it('S8.4.3: reload', async () => {
    const { el } = await open([]);
    http.expectNone(isPromote);
    expect(el.textContent).toContain('Nothing to promote');
    const link = Array.from(el.querySelectorAll('a')).find(
      (a) => a.textContent?.trim() === 'Choose files in the inbox',
    )!;
    expect(link.getAttribute('href')).toBe('/inbox');
  });
});
