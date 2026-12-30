import { provideHttpClient } from '@angular/common/http';
import {
  HttpTestingController,
  provideHttpClientTesting,
} from '@angular/common/http/testing';
import { ApplicationInitStatus, signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { provideRnfToasts, RnfToasts } from '@rn-forge/ng-tailwind';
import type { MaintenanceOut, PlanOut } from '../../api/client';
import { provideApiClient } from '../../core/api-client';
import { LiveState } from '../../core/live/live-state';
import { UNDO_ADAPTER } from '../../domain/dry-run/dry-run-flow';
import { FakeUndoAdapter } from '../../domain/testing/fake-undo-adapter';
import { NAV_ITEMS } from '../../shell/navigation';
import { MaintenancePage } from './maintenance-page';

const KEYS = [
  ['state', 'State folder'],
  ['inbox', 'Inbox'],
  ['trash', 'Trash'],
  ['cache', 'Cache'],
  ['work', 'Work'],
  ['logs', 'Logs'],
  ['backups', 'Database backups'],
  ['beetsDb', 'Beets database'],
  ['apolloDb', 'Apollo database'],
] as const;

const overview = (extra: Partial<MaintenanceOut> = {}): MaintenanceOut => ({
  sizes: KEYS.map(([key]) => ({
    key,
    path: `/music/state/${key}`,
    files: 1204,
    bytes: 2048,
  })),
  logs: [
    { name: 'apollo.log', bytes: 2048, modifiedAt: '2026-01-02T00:00:00Z' },
    { name: 'apollo.log.1', bytes: 10, modifiedAt: '2026-01-01T00:00:00Z' },
  ],
  ...extra,
});

const problem = (detail: string) =>
  [
    { type: 'about:blank', title: 'Error', status: 500, detail },
    {
      status: 500,
      statusText: 'Server Error',
      headers: { 'Content-Type': 'application/problem+json' },
    },
  ] as const;

describe('maintenance page', () => {
  let http: HttpTestingController;

  beforeEach(async () => {
    TestBed.configureTestingModule({
      providers: [
        provideRouter([]),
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
  });

  afterEach(() => http.verify());

  const settle = async (fixture: ComponentFixture<unknown>) => {
    for (let i = 0; i < 4; i++) {
      await new Promise((r) => setTimeout(r));
      fixture.detectChanges();
      await fixture.whenStable();
    }
  };
  const request = async (
    fixture: ComponentFixture<unknown>,
    method: string,
    path: string,
  ) => {
    fixture.detectChanges();
    await new Promise((r) => setTimeout(r));
    return http.expectOne(
      (r) => r.method === method && r.url.split('?')[0].endsWith(path),
    );
  };
  const el = (fixture: ComponentFixture<unknown>) =>
    fixture.nativeElement as HTMLElement;
  const text = (fixture: ComponentFixture<unknown>) =>
    el(fixture).textContent?.replace(/\s+/g, ' ');
  const button = (fixture: ComponentFixture<unknown>, label: string) =>
    [...el(fixture).querySelectorAll('button')].find(
      (b) => b.textContent?.trim() === label,
    ) as HTMLButtonElement;
  const loaded = async (answer: MaintenanceOut = overview()) => {
    const fixture = TestBed.createComponent(MaintenancePage);
    (await request(fixture, 'GET', '/v1/maintenance')).flush(answer);
    await settle(fixture);
    return fixture;
  };

  it('S14.4.2: storage', async () => {
    const fixture = await loaded();
    expect(el(fixture).querySelector('h1')?.textContent?.trim()).toBe(
      'Maintenance',
    );
    expect(text(fixture)).toContain('Storage, logs and configuration');
    expect(text(fixture)).toContain('The state folder includes the rest.');
    expect(
      [...el(fixture).querySelectorAll('thead th')].map((c) =>
        c.textContent?.trim(),
      ),
    ).toEqual(['Name', 'Path', 'Files', 'Size']);
    for (const [key, name] of KEYS) {
      expect(
        [
          ...el(fixture).querySelectorAll(
            `[data-testid="size-${key}"] th, [data-testid="size-${key}"] td`,
          ),
        ].map((c) => c.textContent?.trim()),
      ).toEqual([name, `/music/state/${key}`, '1,204', '2.0 KB']);
    }
    expect(
      NAV_ITEMS.find((item) => item.href === '/maintenance')?.unbuilt,
    ).toBeUndefined();
  });

  it('S14.4.2: logs', async () => {
    const fixture = await loaded();
    const select = el(fixture).querySelector(
      'select[aria-label="Log file"]',
    ) as HTMLSelectElement;
    expect([...select.options].map((o) => o.textContent?.trim())).toEqual([
      'apollo.log — 2.0 KB',
      'apollo.log.1 — 10 B',
    ]);
    expect(select.value).toBe('apollo.log');
    const tail = () => el(fixture).querySelector('pre[aria-label="Log tail"]');

    button(fixture, 'Show last 500 lines').click();
    const first = await request(
      fixture,
      'GET',
      '/v1/maintenance/logs/apollo.log',
    );
    expect(first.request.urlWithParams).toContain('lines=500');
    first.flush({ name: 'apollo.log', lines: ['one', 'two'], totalLines: 2 });
    await settle(fixture);
    expect(tail()?.textContent).toBe('one\ntwo');

    select.value = 'apollo.log.1';
    select.dispatchEvent(new Event('change'));
    await settle(fixture);
    expect(tail()).toBeNull();
    button(fixture, 'Show last 500 lines').click();
    (await request(fixture, 'GET', '/v1/maintenance/logs/apollo.log.1')).flush({
      name: 'apollo.log.1',
      lines: ['old'],
      totalLines: 1,
    });
    await settle(fixture);
    expect(tail()?.textContent).toBe('old');

    const none = await loaded(overview({ logs: [] }));
    expect(text(none)).toContain('No log files');
    expect(el(none).querySelector('select')).toBeNull();
  });

  it('S14.4.2: config', async () => {
    const fixture = await loaded();
    expect(el(fixture).querySelector('pre')).toBeNull();
    const settings = { bindHost: '127.0.0.1' };
    const beets = { directory: '/music/library' };

    button(fixture, 'Show configuration').click();
    (await request(fixture, 'GET', '/v1/maintenance/config')).flush({
      path: '/music/state/config.yaml',
      settings,
      beets,
    });
    await settle(fixture);
    expect(text(fixture)).toContain('Apollo settings');
    expect(text(fixture)).toContain('Beets configuration');
    expect(
      [...el(fixture).querySelectorAll('pre')].map((p) => p.textContent),
    ).toEqual([
      JSON.stringify(settings, null, 2),
      JSON.stringify(beets, null, 2),
    ]);
  });

  it('S14.4.2: rebuild', async () => {
    const fixture = await loaded();
    const toasts = TestBed.inject(RnfToasts);
    const rebuild = button(fixture, 'Rebuild caches');

    rebuild.click();
    const post = await request(
      fixture,
      'POST',
      '/v1/maintenance/caches/rebuild',
    );
    expect(rebuild.disabled).toBe(true);
    post.flush(null, { status: 204, statusText: 'No Content' });
    await settle(fixture);
    expect(rebuild.disabled).toBe(false);
    expect(toasts.toasts().slice(-1)[0].options).toMatchObject({
      message: 'Caches rebuild on the next read',
      tone: 'success',
    });
  });

  it('S14.4.2: failure', async () => {
    const fixture = TestBed.createComponent(MaintenancePage);
    (await request(fixture, 'GET', '/v1/maintenance')).flush(
      ...problem('No sizes'),
    );
    await settle(fixture);
    expect(text(fixture)).toContain('Could not complete that');
    expect(text(fixture)).toContain('No sizes');

    button(fixture, 'Rebuild caches').click();
    (await request(fixture, 'POST', '/v1/maintenance/caches/rebuild')).flush(
      ...problem('No rebuild'),
    );
    await settle(fixture);
    expect(text(fixture)).toContain('No rebuild');
    expect(button(fixture, 'Rebuild caches').disabled).toBe(false);
    expect(TestBed.inject(RnfToasts).toasts()).toHaveLength(0);

    button(fixture, 'Show configuration').click();
    (await request(fixture, 'GET', '/v1/maintenance/config')).flush(
      ...problem('No config'),
    );
    await settle(fixture);
    expect(text(fixture)).toContain('No config');
  });

  const PRUNE = '/v1/maintenance/history/prune';
  const EMPTY = '/v1/maintenance/trash/empty';
  const cleanupPlan = (extra: Partial<PlanOut> = {}): PlanOut => ({
    planToken: 'p1',
    items: [
      {
        id: 0,
        path: '2026-01-01 10:00 · abcd1234',
        before: { entries: 3 },
        after: { entries: null },
      },
    ],
    refusals: [],
    affected: 1,
    truncated: false,
    ...extra,
  });
  const removed = (failed = 0) => ({
    batchId: 'b9',
    files: 1,
    bytes: 10,
    failed,
  });
  const dialog = () => document.body.querySelector('app-dry-run-dialog');
  const heading = () => dialog()?.querySelector('h2')?.textContent?.trim();
  const press = async (fixture: ComponentFixture<unknown>, label: string) => {
    const found = [...(dialog()?.querySelectorAll('button') ?? [])].find(
      (b) => b.textContent?.trim() === label,
    );
    expect(found, `button ${label}`).toBeTruthy();
    found?.click();
    await settle(fixture);
  };
  /** Clicks a cleanup button and answers its dry run. */
  const preview = async (
    fixture: ComponentFixture<unknown>,
    label: string,
    path: string,
    answer = cleanupPlan(),
  ) => {
    button(fixture, label).click();
    const dry = await request(fixture, 'POST', path);
    dry.flush(answer);
    await settle(fixture);
    return dry.request.body;
  };
  const reloaded = async (
    fixture: ComponentFixture<unknown>,
    answer = overview(),
  ) => {
    (await request(fixture, 'GET', '/v1/maintenance')).flush(answer);
    await settle(fixture);
  };
  const lastToast = () =>
    TestBed.inject(RnfToasts).toasts().slice(-1)[0].options;

  it('S14.5.2: prune', async () => {
    const fixture = await loaded();
    const days = el(fixture).querySelector(
      'input[aria-label="Older than (days)"]',
    ) as HTMLInputElement;
    expect(days.value).toBe('90');
    for (const value of ['', '0', '1.5']) {
      days.value = value;
      days.dispatchEvent(new Event('input'));
      await settle(fixture);
      expect(button(fixture, 'Prune history').disabled, value).toBe(true);
    }
    days.value = '90';
    days.dispatchEvent(new Event('input'));
    await settle(fixture);
    expect(text(fixture)).toContain('Neither can be undone.');

    expect(await preview(fixture, 'Prune history', PRUNE)).toEqual({
      dryRun: true,
      olderThanDays: 90,
    });
    expect(heading()).toBe('Prune history — cannot be undone');
    await press(fixture, 'Apply');
    const apply = await request(fixture, 'POST', PRUNE);
    expect(apply.request.body).toEqual({
      dryRun: false,
      olderThanDays: 90,
      planToken: 'p1',
    });
    apply.flush(removed());
    await settle(fixture);
    await reloaded(fixture);
    expect(lastToast().message).toBe('Changes applied');
    expect(lastToast().action).toBeUndefined();
    expect(text(fixture)).not.toContain('could not be removed');
  });

  it('S14.5.2: empty', async () => {
    const fixture = await loaded();
    expect(
      await preview(
        fixture,
        'Empty trash',
        EMPTY,
        cleanupPlan({ affected: 250, truncated: true }),
      ),
    ).toEqual({ dryRun: true });
    expect(heading()).toBe('Empty trash — cannot be undone — 250 in total');
    expect(dialog()?.textContent).toContain('Showing the first 1');
    await press(fixture, 'Apply');
    const apply = await request(fixture, 'POST', EMPTY);
    expect(apply.request.body).toEqual({ dryRun: false, planToken: 'p1' });
    apply.flush(removed());
    await settle(fixture);
    await reloaded(fixture, overview({ logs: [] }));
    expect(text(fixture)).toContain('No log files');
    expect(lastToast().action).toBeUndefined();
  });

  it('S14.5.2: unfinished', async () => {
    const fixture = await loaded();
    await preview(
      fixture,
      'Prune history',
      PRUNE,
      cleanupPlan({
        items: [],
        affected: 0,
        refusals: [
          { id: 0, code: 'unfinished', message: 'Batch abcd never finished' },
        ],
      }),
    );
    expect(dialog()?.textContent).toContain(
      'History: Batch abcd never finished',
    );
    expect(dialog()?.textContent).not.toContain('Staged file');
    await press(fixture, 'Close');
  });

  it('S14.5.2: failure', async () => {
    const fixture = await loaded();
    const refuse = async (type: string, detail: string) => {
      await press(fixture, 'Apply');
      (await request(fixture, 'POST', EMPTY)).flush(
        { type, title: 'Conflict', status: 409, detail },
        {
          status: 409,
          statusText: 'Conflict',
          headers: { 'Content-Type': 'application/problem+json' },
        },
      );
      await settle(fixture);
    };

    await preview(fixture, 'Empty trash', EMPTY);
    await refuse('about:blank', 'A job is running');
    expect(text(fixture)).toContain('A job is running');

    // A stale plan is previewed again, not replayed.
    await preview(fixture, 'Empty trash', EMPTY);
    await refuse('/problems/plan-stale', 'Stale');
    (await request(fixture, 'POST', EMPTY)).flush(
      cleanupPlan({ planToken: 'p2' }),
    );
    await settle(fixture);
    await press(fixture, 'Apply');
    const apply = await request(fixture, 'POST', EMPTY);
    expect(apply.request.body).toEqual({ dryRun: false, planToken: 'p2' });
    apply.flush(removed(2));
    await settle(fixture);
    await reloaded(fixture);
    expect(text(fixture)).toContain('2 files could not be removed');
  });
});
