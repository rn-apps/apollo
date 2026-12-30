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
} from '@rn-forge/ng/core';
import { provideRnfToasts } from '@rn-forge/ng-tailwind';
import { GridHarness } from '@rn-forge/ng-tailwind/testing';
import type {
  InboxFileOut,
  InboxPlanOut,
  ProposalOut,
  ProposalsOut,
} from '../../api/client';
import { provideApiClient } from '../../core/api-client';
import { LiveState } from '../../core/live/live-state';
import { UNDO_ADAPTER } from '../../domain/dry-run/dry-run-flow';
import { inboxEditorProviders } from '../../domain/media-editor/inbox-editor-providers';
import { FakeUndoAdapter } from '../../domain/testing/fake-undo-adapter';
import { buildTrail } from '../../shell/breadcrumbs';
import { InboxPage } from './inbox-page';
import { ParsePage } from './parse-page';
import { Promotion } from './promotion';

const file = (path: string): InboxFileOut => ({
  path,
  name: path.slice(path.lastIndexOf('/') + 1),
  title: null,
  filesize: 1,
  mtime: 1,
  check: { state: 'ready', missing: [], leftovers: [] },
});

const listPage = (names: string[]) => ({
  items: names.map(file),
  nextPageToken: null,
  totalSize: names.length,
  states: {},
  missing: {},
});

const fieldsAnswer = {
  items: [
    { name: 'title', label: 'Title', kind: 'text', group: 'identity' },
    { name: 'artist', label: 'Artist', kind: 'text', group: 'identity' },
    { name: 'track', label: 'Track', kind: 'integer', group: 'identity' },
    { name: 'comp', label: 'Compilation', kind: 'boolean', group: 'identity' },
  ],
};

const proposed = (
  path: string,
  fields: ProposalOut['fields'],
  error: string | null = null,
): ProposalOut => ({
  target: `inbox:${path}`,
  path,
  source: 'filename',
  fields,
  error,
});

const field = (
  name: string,
  value: string,
  confidence: 'high' | 'low' = 'high',
  current: string | null = null,
): ProposalOut['fields'][number] => ({
  field: name,
  current,
  proposed: value,
  confidence,
});

const paths = Array.from({ length: 12 }, (_, i) => `dir/a - song ${i + 1}.mp3`);
const items = [
  ...paths
    .slice(0, 9)
    .map((p, i) =>
      proposed(p, [field('artist', 'a'), field('title', `song ${i + 1}`)]),
    ),
  ...paths
    .slice(9)
    .map((p) => proposed(p, [], 'Filename does not contain separator')),
];

const answer = (
  rows: ProposalOut[] = items,
  pattern: string | null = '<artist> - <title>',
): ProposalsOut => ({
  items: rows,
  pattern,
  patterns: pattern
    ? [
        { pattern: '<artist> - <title>', fits: 9 },
        { pattern: '<title>', fits: 12 },
      ]
    : [],
});

const isList = (r: { method: string; url: string }) =>
  r.method === 'GET' && /\/v1\/inbox(\?|$)/.test(r.url);
const isProposals = (r: { url: string }) => r.url.endsWith('/v1/proposals');
const isAccept = (r: { url: string }) => r.url.endsWith('/v1/proposals/accept');
const isFields = (r: { url: string }) => r.url.includes('/v1/fields');

interface Sent {
  items: { target: string; changes: Record<string, unknown> }[];
  dryRun: boolean;
  planToken?: string;
}

/** A plan that changes every target asked for. */
const planFor = (req: TestRequest, planToken = 't1'): InboxPlanOut => {
  const sent = (req.request.body as Sent).items;
  return {
    items: sent.map((i) => ({
      target: i.target,
      path: i.target.slice('inbox:'.length),
      before: {},
      after: {},
    })),
    refusals: [],
    affected: sent.length,
    truncated: false,
    planToken,
  };
};

describe('parse page', () => {
  let http: HttpTestingController;
  let undo: FakeUndoAdapter;

  beforeAll(() => {
    HTMLElement.prototype.scrollTo ??= () => undefined;
  });

  beforeEach(async () => {
    localStorage.clear();
    undo = new FakeUndoAdapter({ items: [], refusals: [], token: 'u1' });
    TestBed.configureTestingModule({
      providers: [
        provideRouter([
          {
            path: 'inbox',
            component: InboxPage,
            providers: inboxEditorProviders(),
          },
          {
            path: 'inbox/parse',
            component: ParsePage,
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
          useValue: { status: signal(null), lastFrames: signal(new Map()) },
        },
      ],
    });
    await TestBed.inject(ApplicationInitStatus).donePromise;
    http = TestBed.inject(HttpTestingController);
  });

  afterEach(() => vi.useRealTimers());

  const answerFields = () => {
    for (const req of http.match(isFields)) req.flush(fieldsAnswer);
  };

  const settle = async (fixture: ComponentFixture<unknown>) => {
    for (let i = 0; i < 4; i++) {
      fixture.detectChanges();
      await fixture.whenStable();
    }
    await new Promise((r) => setTimeout(r));
    fixture.detectChanges();
    answerFields();
    await fixture.whenStable();
    fixture.detectChanges();
  };

  /** Answers the pending dry run of the accept route. */
  const answerAccept = async (
    harness: RouterTestingHarness,
    token = 't1',
  ): Promise<TestRequest> => {
    const req = http.expectOne(isAccept);
    req.flush(planFor(req, token));
    await settle(harness.fixture);
    return req;
  };

  const answerProposals = async (
    harness: RouterTestingHarness,
    body = answer(),
    token = 't1',
  ) => {
    const req = http.expectOne(isProposals);
    req.flush(body);
    await settle(harness.fixture);
    if (body.items.some((i) => i.fields.some((f) => f.confidence === 'high'))) {
      await answerAccept(harness, token);
    }
    return req;
  };

  const open = async (selected: string[] = paths, body = answer()) => {
    TestBed.inject(Promotion).paths.set(selected);
    const harness = await RouterTestingHarness.create();
    const el = harness.fixture.nativeElement as HTMLElement;
    await harness.navigateByUrl('/inbox/parse', ParsePage);
    await settle(harness.fixture);
    const req = selected.length ? await answerProposals(harness, body) : null;
    return { harness, el, req };
  };

  const text = (node: Element | null | undefined) =>
    node?.textContent?.replace(/\s+/g, ' ').trim();

  const button = (root: ParentNode, label: string) =>
    Array.from(root.querySelectorAll('button')).find((b) => text(b) === label);

  const link = (root: ParentNode, label: string) =>
    Array.from(root.querySelectorAll('a')).find((a) => text(a) === label);

  const applyButton = (el: HTMLElement) =>
    el.querySelector<HTMLButtonElement>('[data-testid=apply]')!;

  const disabled = (b: HTMLButtonElement) =>
    b.disabled || b.getAttribute('aria-disabled') === 'true';

  const rows = (el: HTMLElement) => Array.from(el.querySelectorAll('tbody tr'));

  const box = (row: Element, label: string) =>
    Array.from(row.querySelectorAll('label'))
      .find((l) => text(l)?.startsWith(`${label}:`))!
      .querySelector<HTMLInputElement>('input[type=checkbox]')!;

  const patternInput = (el: HTMLElement) =>
    el.querySelector<HTMLInputElement>('input[spellcheck=false]')!;

  const type = (el: HTMLElement, value: string) => {
    const input = patternInput(el);
    input.value = value;
    input.dispatchEvent(new Event('input'));
  };

  it('S9.5.2: entry', async () => {
    const harness = await RouterTestingHarness.create();
    const el = harness.fixture.nativeElement as HTMLElement;
    el.style.cssText = 'height: 400px; display: block';
    await harness.navigateByUrl('/inbox', InboxPage);
    await settle(harness.fixture);
    http.expectOne(isList).flush(listPage(['a.mp3', 'b.mp3', 'c.mp3']));
    await settle(harness.fixture);
    const grid = await TestbedHarnessEnvironment.harnessForFixture(
      harness.fixture,
      GridHarness,
    );
    const listed = await grid.getRows();
    await listed[1].toggleCheckbox();
    await listed[0].toggleCheckbox();
    await settle(harness.fixture);

    button(el, 'Parse tags')!.click();
    await settle(harness.fixture);
    expect(TestBed.inject(Router).url).toBe('/inbox/parse');
    const req = http.expectOne(isProposals);
    expect(req.request.body).toEqual({
      targets: ['inbox:a.mp3', 'inbox:b.mp3'],
      sources: ['filename'],
      pattern: null,
    });
    expect(text(el.querySelector('h1'))).toBe('Parse tags');
    expect(buildTrail(new URL('/inbox/parse', 'http://apollo.local'))).toEqual([
      { label: 'Inbox', href: '/inbox' },
      { label: 'Parse tags' },
    ]);
  });

  it('S9.5.2: best pattern', async () => {
    const { el } = await open();
    expect(patternInput(el).value).toBe('<artist> - <title>');
    const best = button(el, '<artist> - <title> · fits 9 of 12')!;
    expect(best.getAttribute('aria-pressed')).toBe('true');
    const other = button(el, '<title> · fits 12 of 12')!;
    expect(other.getAttribute('aria-pressed')).toBe('false');
    expect(el.textContent).toContain('Sample: a - song 1');
    expect(el.textContent).toContain(
      'Supported: <title>, <artist>, <track>, <skip>',
    );
    expect(rows(el)).toHaveLength(9);
    expect(text(rows(el)[0])).toContain(paths[0]);
    expect(text(rows(el)[0])).toContain('Artist: — → a');
    expect(text(rows(el)[0])).toContain('Title: — → song 1');
  });

  it('S9.5.2: pattern change', async () => {
    const { harness, el } = await open();
    expect(disabled(applyButton(el))).toBe(false);
    vi.useFakeTimers();
    const tick = async (ms = 0) => {
      await vi.advanceTimersByTimeAsync(ms);
      harness.fixture.detectChanges();
    };

    type(el, '<title>x');
    type(el, '<title><artist>');
    await tick(399);
    http.expectNone(isProposals);
    expect(disabled(applyButton(el))).toBe(true);
    await tick(1);
    const bad = http.expectOne(isProposals);
    expect(bad.request.body.pattern).toBe('<title><artist>');
    bad.flush(
      {
        type: '/problems/validation',
        title: 'Unprocessable',
        status: 422,
        detail: 'Filename pattern fields must have a literal separator',
      },
      {
        status: 422,
        statusText: 'Unprocessable',
        headers: { 'Content-Type': 'application/problem+json' },
      },
    );
    await tick();
    await tick();
    expect(text(el.querySelector('rnf-field'))).toContain(
      'Filename pattern fields must have a literal separator',
    );
    expect(rows(el)).toHaveLength(0);
    expect(disabled(applyButton(el))).toBe(true);
    http.expectNone(isAccept);

    // A suggestion reloads at once, and a late answer is dropped.
    button(el, '<title> · fits 12 of 12')!.click();
    await tick();
    const late = http.expectOne(isProposals);
    expect(late.request.body.pattern).toBe('<title>');
    button(el, '<artist> - <title> · fits 9 of 12')!.click();
    await tick();
    const next = http.expectOne(isProposals);
    next.flush(answer(items.slice(0, 2)));
    await tick();
    late.flush(answer(items.slice(0, 5), '<title>'));
    await tick();
    expect(rows(el)).toHaveLength(2);
    expect(patternInput(el).value).toBe('<artist> - <title>');
    expect(text(el.querySelector('rnf-field'))).not.toContain('separator');
  });

  it('S9.5.2: skipped', async () => {
    const same = proposed('same.mp3', []);
    const { el } = await open(
      [...paths.slice(0, 11), 'same.mp3'],
      answer([...items.slice(0, 9), same, ...items.slice(9, 11)]),
    );
    expect(el.textContent).toContain('Skipped (2)');
    expect(el.textContent).toContain(paths[9]);
    expect(el.textContent).toContain('Filename does not contain separator');
    expect(el.textContent).toContain('1 already match');
    expect(text(applyButton(el))).toBe('Apply to 9 of 12');
  });

  it('S9.5.2: ticks', async () => {
    const { harness, el } = await open(
      ['a.mp3', 'b.mp3'],
      answer(
        [
          proposed('a.mp3', [
            field('title', 'One', 'high', 'Old'),
            field('artist', 'A', 'low'),
          ]),
          proposed('b.mp3', [field('title', 'Two', 'low')]),
        ],
        null,
      ),
    );
    const [a, b] = rows(el);
    expect(text(a)).toContain('Title: Old → One');
    expect(text(a)).toContain('Artist: — → A low confidence');
    expect(box(a, 'Title').checked).toBe(true);
    expect(box(a, 'Artist').checked).toBe(false);
    expect(box(b, 'Title').checked).toBe(false);
    expect(text(applyButton(el))).toBe('Apply to 1 of 2');

    button(el, 'Select all')!.click();
    await settle(harness.fixture);
    const all = await answerAccept(harness);
    expect(all.request.body).toEqual({
      items: [
        { target: 'inbox:a.mp3', changes: { title: 'One', artist: 'A' } },
        { target: 'inbox:b.mp3', changes: { title: 'Two' } },
      ],
      dryRun: true,
    });
    expect(text(applyButton(el))).toBe('Apply to 2 of 2');

    box(rows(el)[0], 'Title').click();
    await settle(harness.fixture);
    const some = await answerAccept(harness, 't2');
    expect((some.request.body as Sent).items[0].changes).toEqual({
      artist: 'A',
    });

    applyButton(el).click();
    await settle(harness.fixture);
    const sent = http.expectOne(isAccept);
    expect(sent.request.body).toEqual({
      items: (some.request.body as Sent).items,
      dryRun: false,
      planToken: 't2',
    });
    sent.flush({ batchId: 'b1', changed: 2, failed: [] });
    await settle(harness.fixture);
  });

  it('S9.5.2: ticks, none', async () => {
    const { harness, el } = await open();
    button(el, 'Clear all')!.click();
    await settle(harness.fixture);
    http.expectNone(isAccept);
    expect(text(applyButton(el))).toBe('Apply to 0 of 12');
    expect(disabled(applyButton(el))).toBe(true);
  });

  it('S9.5.2: outcome', async () => {
    const selected = ['a.mp3', 'b.mp3'];
    const { harness, el } = await open(
      selected,
      answer([
        proposed('a.mp3', [field('title', 'One')]),
        proposed('b.mp3', [field('title', 'Two')]),
      ]),
    );
    applyButton(el).click();
    await settle(harness.fixture);
    http.expectOne(isAccept).flush({
      batchId: 'b1',
      changed: 1,
      failed: [{ path: 'b.mp3', reason: 'disk full' }],
    });
    await settle(harness.fixture);
    const outcome = el.querySelector('[data-testid=outcome]')!;
    expect(text(outcome)).toContain('Updated 1 file');
    expect(text(outcome)).not.toContain('Updated 1 files');
    expect(text(outcome)).toContain('b.mp3: disk full');

    button(el, 'Undo')!.click();
    await settle(harness.fixture);
    expect(undo.calls).toEqual([{ op: 'preview', arg: 'b1' }]);
    button(
      document.body.querySelector('app-dry-run-dialog')!,
      'Close',
    )!.click();
    await settle(harness.fixture);

    link(outcome, 'Back to inbox')!.click();
    await settle(harness.fixture);
    expect(TestBed.inject(Router).url).toBe('/inbox');
    http.expectOne(isList).flush(listPage([...selected, 'other.mp3']));
    await settle(harness.fixture);
    expect(el.querySelector('rnf-toolbar')?.textContent).toContain(
      '2 selected',
    );
  });

  it('S9.5.2: outcome, stale', async () => {
    const { harness, el } = await open();
    applyButton(el).click();
    await settle(harness.fixture);
    http.expectOne(isAccept).flush(
      { type: '/problems/plan-stale', title: 'Conflict', status: 409 },
      {
        status: 409,
        statusText: 'Conflict',
        headers: { 'Content-Type': 'application/problem+json' },
      },
    );
    await settle(harness.fixture);
    await answerProposals(harness, answer(items.slice(0, 2)), 't2');
    expect(el.textContent).toContain(
      'The files changed. Review the new values.',
    );
    expect(text(applyButton(el))).toBe('Apply to 2 of 12');
  });

  it('S9.5.2: reload', async () => {
    const { el } = await open([]);
    http.expectNone(isProposals);
    expect(el.textContent).toContain('Nothing to parse');
    expect(link(el, 'Choose files in the inbox')!.getAttribute('href')).toBe(
      '/inbox',
    );
    expect(link(el, 'Back to inbox')!.getAttribute('href')).toBe('/inbox');
  });
});
