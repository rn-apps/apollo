import { provideHttpClient } from '@angular/common/http';
import {
  HttpTestingController,
  provideHttpClientTesting,
} from '@angular/common/http/testing';
import { ApplicationInitStatus, signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { provideRnfToasts, RnfToasts } from '@rn-forge/ng-tailwind';
import type { MaintenanceOut } from '../../api/client';
import { provideApiClient } from '../../core/api-client';
import { LiveState } from '../../core/live/live-state';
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
});
