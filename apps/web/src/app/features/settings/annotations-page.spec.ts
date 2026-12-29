import { Dialog } from '@angular/cdk/dialog';
import { provideHttpClient } from '@angular/common/http';
import {
  HttpTestingController,
  provideHttpClientTesting,
  TestRequest,
} from '@angular/common/http/testing';
import { ApplicationInitStatus, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { provideRnfToasts, RnfToasts } from '@rn-forge/ng-tailwind';
import type { OrphansOut, PlanOut } from '../../api/client';
import { provideApiClient } from '../../core/api-client';
import { LiveState } from '../../core/live/live-state';
import { UNDO_ADAPTER } from '../../domain/dry-run/dry-run-flow';
import { FakeUndoAdapter } from '../../domain/testing/fake-undo-adapter';
import { AnnotationsPage } from './annotations-page';
import { SettingsPage } from './settings-page';

const orphans: OrphansOut = {
  items: [
    {
      kind: 'artist',
      key: 'miles',
      name: 'Miles',
      annotation: { artist_type: 'person', aliases: ['Prince of Darkness'] },
      suggestions: [
        {
          key: 'miles davis',
          name: 'Miles Davis',
          score: 0.714,
          annotated: false,
        },
        { key: 'mile', name: 'Mile', score: 0.666, annotated: true },
      ],
    },
    {
      kind: 'album',
      key: 'Old',
      name: 'Old',
      annotation: {},
      suggestions: [],
    },
  ],
};

const plan: PlanOut = {
  affected: 1,
  planToken: 't1',
  items: [
    {
      id: 0,
      path: 'Artist: Miles',
      before: { display_name: 'Miles' },
      after: { display_name: 'Miles Davis' },
    },
  ],
  refusals: [],
  truncated: false,
};

const isOrphans = (r: { method: string; url: string }) =>
  r.method === 'GET' && r.url.endsWith('/v1/annotations/orphans');
const isRelink = (r: { method: string; url: string }) =>
  r.method === 'POST' && r.url.endsWith('/v1/annotations/relink');
const isDelete = (r: { method: string; url: string }) =>
  r.method === 'DELETE' && /\/v1\/annotations\/artist\/miles(\?|$)/.test(r.url);

describe('annotations page', () => {
  let http: HttpTestingController;
  let harness: RouterTestingHarness;

  beforeEach(async () => {
    TestBed.configureTestingModule({
      providers: [
        provideRouter([
          { path: 'settings/annotations', component: AnnotationsPage },
          { path: 'settings', component: SettingsPage },
        ]),
        provideHttpClient(),
        provideHttpClientTesting(),
        ...provideApiClient(),
        provideRnfToasts({ closeLabel: 'Dismiss' }),
        { provide: LiveState, useValue: { status: signal(null) } },
        {
          provide: UNDO_ADAPTER,
          useValue: new FakeUndoAdapter({
            token: 'u1',
            items: [],
            refusals: [],
          }),
        },
      ],
    });
    await TestBed.inject(ApplicationInitStatus).donePromise;
    http = TestBed.inject(HttpTestingController);
    harness = await RouterTestingHarness.create();
  });

  afterEach(() => {
    TestBed.inject(Dialog).closeAll();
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
  const el = () => harness.fixture.nativeElement as HTMLElement;
  const cards = () => [...el().querySelectorAll('[data-testid=orphan]')];
  const button = (label: string, root: ParentNode = document.body) =>
    [...root.querySelectorAll('button')].find(
      (b) => b.textContent?.trim() === label,
    );
  const click = async (label: string) => {
    const found = button(label);
    expect(found, `button ${label}`).toBeTruthy();
    found!.click();
    await next();
  };
  const answer = async (req: TestRequest, body: object) => {
    req.flush(body);
    await next();
    return req;
  };
  const mount = async (body = orphans) => {
    await harness.navigateByUrl('/settings/annotations', AnnotationsPage);
    await next();
    await answer(http.expectOne(isOrphans), body);
  };
  const reloaded = async (body: OrphansOut) => {
    const requests = http.match(isOrphans);
    expect(requests.length).toBeGreaterThan(0);
    for (const req of requests) req.flush(body);
    await next();
  };
  const toast = () => TestBed.inject(RnfToasts).toasts()[0]?.options;

  it('S7.6.2: lists', async () => {
    await mount();
    expect(el().querySelector('h1')?.textContent?.trim()).toBe(
      'Annotation linkage',
    );
    expect(
      [...el().querySelectorAll('nav li > :first-child')].map((c) =>
        c.textContent?.trim(),
      ),
    ).toEqual(['Admin', 'Settings', 'Annotations']);
    expect(el().textContent).toContain(
      'Non-tag facts survive renames; nothing is relinked without confirmation.',
    );
    expect(el().textContent).toContain(
      'Annotations are retained after external renames. Suggestions are never applied automatically.',
    );
    expect(
      cards().map((c) => c.querySelector('h2')?.textContent?.trim()),
    ).toEqual(['Artist: Miles', 'Album: Old']);
    expect(
      cards()[0]
        .querySelector('[data-testid=orphan-fields]')
        ?.textContent?.trim(),
    ).toBe('artist_type: person · aliases: Prince of Darkness');
    expect(cards()[1].querySelector('[data-testid=orphan-fields]')).toBeNull();
    expect(button('Miles Davis 71%', cards()[0])).toBeTruthy();
    expect(button('Mile 67%', cards()[0])).toBeTruthy();
    expect(button('Delete', cards()[1])).toBeTruthy();
    expect(el().textContent).not.toContain('No orphaned annotations.');
  });

  it('S7.6.2: lists (empty)', async () => {
    await mount({ items: [] });
    expect(cards()).toHaveLength(0);
    expect(el().textContent).toContain('No orphaned annotations.');
  });

  it('S7.6.2: relink', async () => {
    await mount();
    await click('Miles Davis 71%');
    const body = { kind: 'artist', fromKey: 'miles', toKey: 'miles davis' };
    const preview = await answer(http.expectOne(isRelink), plan);
    expect(preview.request.body).toEqual({ ...body, dryRun: true });
    await click('Apply');
    const apply = await answer(http.expectOne(isRelink), { batchId: 'b1' });
    expect(apply.request.body).toEqual({
      ...body,
      dryRun: false,
      planToken: 't1',
    });
    await reloaded({ items: [] });
    expect(el().textContent).toContain('No orphaned annotations.');
    expect(toast()?.action?.label).toBe('Undo');
  });

  it('S7.6.2: conflict', async () => {
    await mount();
    for (const [label, strategy] of [
      ['Merge', 'merge'],
      ['Keep existing', 'keep_target'],
      ['Replace existing', 'keep_source'],
    ]) {
      await click('Mile 67%');
      http.expectNone(isRelink);
      expect(cards()[0].textContent).toContain(
        'Mile already has an annotation.',
      );
      await click(label);
      const preview = await answer(http.expectOne(isRelink), plan);
      expect(preview.request.body).toEqual({
        kind: 'artist',
        fromKey: 'miles',
        toKey: 'mile',
        strategy,
        dryRun: true,
      });
      await click('Cancel');
    }
  });

  it('S7.6.2: delete', async () => {
    await mount();
    await click('Delete');
    const preview = await answer(http.expectOne(isDelete), plan);
    expect(preview.request.urlWithParams).toContain('dryRun=true');
    await click('Apply');
    const apply = await answer(http.expectOne(isDelete), { batchId: 'b1' });
    expect(apply.request.urlWithParams).toContain('planToken=t1');
    await reloaded({ items: [] });
    expect(cards()).toHaveLength(0);
  });

  it('S7.6.2: delete fails', async () => {
    await mount();
    await click('Delete');
    http.expectOne(isDelete).flush(
      {
        type: '/problems/library-busy',
        title: 'Conflict',
        status: 409,
        detail: 'Library is busy',
      },
      {
        status: 409,
        statusText: 'Conflict',
        headers: { 'Content-Type': 'application/problem+json' },
      },
    );
    await next();
    expect(toast()?.message).toContain('Library is busy');
    expect(toast()?.tone).toBe('danger');
  });

  it('S7.6.2: link', async () => {
    await harness.navigateByUrl('/settings', SettingsPage);
    await next();
    http.expectOne((r) => r.url.endsWith('/v1/settings'));
    const link = [...el().querySelectorAll('a')].find(
      (a) => a.textContent?.trim() === 'Annotations',
    );
    expect(link?.getAttribute('href')).toBe('/settings/annotations');
  });
});
