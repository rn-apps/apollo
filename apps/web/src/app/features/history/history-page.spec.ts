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
import { injectInvalidation } from '@rn-forge/ng/core';
import { provideRnfToasts } from '@rn-forge/ng-tailwind';
import type { AuditBatchOut, AuditEntryOut } from '../../api/client';
import { provideApiClient } from '../../core/api-client';
import type { JobFrame } from '../../core/live/frames';
import { LiveState } from '../../core/live/live-state';
import { UNDO_ADAPTER } from '../../domain/dry-run/dry-run-flow';
import { FakeUndoAdapter } from '../../domain/testing/fake-undo-adapter';
import { HistoryPage } from './history-page';

const fake = {
  status: signal(null),
  jobs: signal<ReadonlyMap<string, JobFrame>>(new Map()),
  lastFrames: signal<ReadonlyMap<string, JobFrame>>(new Map()),
};

function batch(
  batchId: string,
  extra: Partial<AuditBatchOut> = {},
): AuditBatchOut {
  return {
    batchId,
    createdAt: '2026-01-01T00:00:00Z',
    entryCount: 1,
    failedCount: 0,
    undoableCount: 1,
    undoneCount: 0,
    job: null,
    ops: { tag_write: 1 },
    ...extra,
  };
}

function entry(id: string, extra: Partial<AuditEntryOut> = {}): AuditEntryOut {
  return {
    id,
    batchId: 'b1',
    backupPath: null,
    createdAt: '2026-01-01T00:00:00Z',
    error: null,
    itemId: 1,
    jobId: null,
    op: 'tag_write',
    pathAfter: '/m/a.mp3',
    pathBefore: '/m/a.mp3',
    revertsId: null,
    state: 'applied' as AuditEntryOut['state'],
    tagsAfter: null,
    tagsBefore: null,
    undoError: null,
    undoneAt: null,
    ...extra,
  };
}

const b1 = batch('b1', {
  entryCount: 4,
  ops: { tag_write: 3, file_move: 1 },
  job: { id: 'j1', type: 'bulk_edit', state: 'succeeded', progressNote: null },
});
const b2 = batch('b2', {
  undoableCount: 0,
  undoneCount: 1,
  failedCount: 2,
  ops: { mystery: 1 },
});

const undo = new FakeUndoAdapter({
  token: 'u1',
  items: [
    {
      target: { kind: 'track', id: 1 },
      before: { title: 'B' },
      after: { title: 'A' },
    },
  ],
  refusals: [],
});

const isBatches = (r: { method: string; url: string }) =>
  r.method === 'GET' && r.url.includes('/v1/audit/batches');
const isEntries = (r: { method: string; url: string }) =>
  r.method === 'GET' && /\/v1\/audit(\?|$)/.test(r.url);

const setWidth = (value: number) => {
  Object.defineProperty(window, 'innerWidth', { configurable: true, value });
  window.dispatchEvent(new Event('resize'));
};

describe('history page', () => {
  const width = window.innerWidth;
  let http: HttpTestingController;

  beforeEach(async () => {
    undo.calls.length = 0;
    setWidth(1400);
    TestBed.configureTestingModule({
      providers: [
        provideRouter([{ path: 'history', component: HistoryPage }]),
        provideHttpClient(),
        provideHttpClientTesting(),
        ...provideApiClient(),
        provideRnfToasts({ closeLabel: 'Dismiss' }),
        { provide: LiveState, useValue: fake },
        { provide: UNDO_ADAPTER, useValue: undo },
      ],
    });
    await TestBed.inject(ApplicationInitStatus).donePromise;
    http = TestBed.inject(HttpTestingController);
  });

  afterEach(() => {
    http.verify();
    setWidth(width);
  });

  const tick = () => new Promise((r) => setTimeout(r));
  const settle = async (fixture: ComponentFixture<unknown>) => {
    for (let i = 0; i < 4; i++) {
      fixture.detectChanges();
      await fixture.whenStable();
    }
  };
  const size = (element: HTMLElement) => {
    element.style.cssText = 'height: 400px; width: 1000px; display: block';
  };
  const mount = () => {
    const fixture = TestBed.createComponent(HistoryPage);
    size(fixture.nativeElement as HTMLElement);
    fixture.detectChanges();
    return fixture;
  };
  const request = async (
    fixture: ComponentFixture<unknown>,
    match: (r: { method: string; url: string }) => boolean,
  ): Promise<TestRequest> => {
    await tick();
    const req = http.expectOne(match);
    await settle(fixture);
    return req;
  };
  const answer = async (
    fixture: ComponentFixture<unknown>,
    items: AuditBatchOut[],
  ) => {
    const req = await request(fixture, isBatches);
    req.flush({ items, nextPageToken: null });
    await settle(fixture);
    return req;
  };
  const el = (fixture: ComponentFixture<unknown>) =>
    fixture.nativeElement as HTMLElement;
  const squash = (node: Element | null | undefined) =>
    node?.textContent?.replace(/\s+/g, ' ').trim();
  const gridRows = (fixture: ComponentFixture<unknown>) => [
    ...el(fixture).querySelectorAll<HTMLElement>('[role=row][data-row-index]'),
  ];
  const cells = (row: HTMLElement) => [
    ...row.querySelectorAll<HTMLElement>('[role=gridcell]'),
  ];
  const button = (root: ParentNode, label: string) =>
    [...root.querySelectorAll('button')].find(
      (b) => b.textContent?.trim() === label,
    );
  const meta = (fixture: ComponentFixture<unknown>) =>
    squash(el(fixture).querySelector('[data-testid=hero-meta]'));

  it('S14.3.1: lists batches', async () => {
    const fixture = mount();
    const req = await answer(fixture, [b1, b2]);
    expect(req.request.urlWithParams).toContain('pageSize=50');
    expect(req.request.urlWithParams).not.toContain('jobId');
    expect(el(fixture).querySelector('h1')?.textContent?.trim()).toBe(
      'History',
    );
    expect(meta(fixture)).toBe('Changes apollo made, newest first');
    const [first, second] = gridRows(fixture).map((r) => cells(r));
    expect(first[0].querySelector('[title]')?.getAttribute('title')).toBe(
      b1.createdAt,
    );
    expect(squash(first[1].querySelector('span > span'))).toBe(
      'Tags 3, Move 1',
    );
    expect(squash(first[1].querySelector('a'))).toBe('bulk_edit');
    expect(first[1].querySelector('a')?.getAttribute('href')).toBe('/jobs/j1');
    expect(squash(first[2])).toBe('4');
    expect(squash(first[3])).toBe('0');
    expect(button(first[4], 'Undo')?.disabled).toBe(false);
    expect(squash(second[1])).toContain('mystery 1');
    expect(squash(second[1])).toContain('Direct change');
    expect(second[1].querySelector('a')).toBeNull();
    expect(squash(second[3])).toBe('1 · 2 failed');
    expect(button(second[4], 'Undo')?.disabled).toBe(true);
  });

  it('S14.3.1: entries', async () => {
    const fixture = mount();
    await answer(fixture, [b1]);
    const aside = () => el(fixture).querySelector('aside') as HTMLElement;
    expect(squash(aside())).toBe('Select a change to see its entries');

    cells(gridRows(fixture)[0])[0].click();
    await settle(fixture);
    const req = await request(fixture, isEntries);
    expect(req.request.urlWithParams).toContain('batchId=b1');
    expect(req.request.urlWithParams).toContain('pageSize=100');
    req.flush({
      items: [
        entry('e1', {
          tagsBefore: { title: 'A', genre: ['Jazz'], artist: 'X' },
          tagsAfter: { title: 'B', genre: ['Jazz', 'Blues'], artist: 'X' },
        }),
        entry('e2', {
          op: 'file_move',
          pathBefore: '/m/a.mp3',
          pathAfter: '/m/b.mp3',
          state: 'failed' as AuditEntryOut['state'],
          error: 'disk full',
          undoError: 'still full',
          undoneAt: '2026-01-02T00:00:00Z',
        }),
      ],
      nextPageToken: 't2',
    });
    await settle(fixture);
    const blocks = () => [
      ...aside().querySelectorAll('[data-testid=batch-entry]'),
    ];
    const [tags, move] = blocks().map((b) => squash(b) ?? '');
    expect(tags).toContain('Tags');
    expect(tags).toContain('/m/a.mp3');
    expect(tags).not.toContain('→ /m');
    expect(tags).toContain('title: A → B');
    expect(tags).toContain('genre: Jazz → Jazz, Blues');
    expect(tags).not.toContain('artist');
    expect(tags).not.toContain('Failed');
    expect(tags).not.toContain('Undone');
    expect(move).toContain('Move');
    expect(move).toContain('/m/a.mp3 → /m/b.mp3');
    expect(move).toContain('Failed');
    expect(move).toContain('Undone');
    expect(move).toContain('disk full');
    expect(move).toContain('still full');

    button(aside(), 'Load more')?.click();
    const more = await request(fixture, isEntries);
    expect(more.request.urlWithParams).toContain('pageToken=t2');
    more.flush({ items: [entry('e3')], nextPageToken: null });
    await settle(fixture);
    expect(blocks()).toHaveLength(3);
    expect(button(aside(), 'Load more')).toBeUndefined();

    TestBed.runInInjectionContext(() => injectInvalidation()).invalidate(
      'audit',
    );
    await settle(fixture);
    await tick();
    const [undone] = http.match(isEntries);
    undone.flush({
      items: [entry('e1', { undoneAt: '2026-01-02T00:00:00Z' })],
      nextPageToken: null,
    });
    await answer(fixture, [b1]);
    expect(blocks()).toHaveLength(1);
    expect(squash(blocks()[0])).toContain('Undone');
  });

  it('S14.3.1: narrow', async () => {
    setWidth(390);
    const fixture = mount();
    await answer(fixture, [b1]);
    expect(el(fixture).querySelector('aside')).toBeNull();
    expect(cells(gridRows(fixture)[0])).toHaveLength(3);

    cells(gridRows(fixture)[0])[0].click();
    await settle(fixture);
    const req = await request(fixture, isEntries);
    req.flush({ items: [entry('e1')], nextPageToken: null });
    await settle(fixture);
    const dialog = () => document.body.querySelector('[role=dialog]');
    expect(dialog()?.querySelector('h2')?.textContent?.trim()).toBe('Changes');
    expect(dialog()?.textContent).toContain('/m/a.mp3');
    button(dialog() as Element, 'Close')?.click();
    await settle(fixture);
    expect(dialog()).toBeNull();
  });

  it('S14.3.1: undo', async () => {
    const fixture = mount();
    await answer(fixture, [b1]);
    button(gridRows(fixture)[0], 'Undo')?.click();
    await settle(fixture);
    expect(undo.calls).toEqual([{ op: 'preview', arg: 'b1' }]);
    // The click did not reach the row.
    http.expectNone(isEntries);
    button(document.body, 'Apply')?.click();
    await settle(fixture);
    expect(undo.calls).toEqual([
      { op: 'preview', arg: 'b1' },
      { op: 'apply', arg: 'u1' },
    ]);
  });

  it('S14.3.1: one job', async () => {
    const harness = await RouterTestingHarness.create();
    size(harness.fixture.nativeElement as HTMLElement);
    await harness.navigateByUrl('/history?job=j1', HistoryPage);
    const fixture = harness.fixture;
    const host = harness.routeNativeElement as HTMLElement;
    size(host);
    const req = await answer(fixture, [b1]);
    expect(req.request.urlWithParams).toContain('jobId=j1');
    expect(meta(fixture)).toBe('Changes made by one job');

    button(host, 'Show all changes')?.click();
    await settle(fixture);
    const all = await answer(fixture, [b1, b2]);
    expect(all.request.urlWithParams).not.toContain('jobId');
    expect(meta(fixture)).toBe('Changes apollo made, newest first');
    expect(gridRows(fixture)).toHaveLength(2);
    expect(button(host, 'Show all changes')).toBeUndefined();
    expect(TestBed.inject(Router).url).toBe('/history');
  });

  it('S14.3.1: empty', async () => {
    const fixture = mount();
    await answer(fixture, []);
    expect(squash(el(fixture).querySelector('rnf-empty-state'))).toBe(
      'No changes yet',
    );
  });
});
