import { provideHttpClient } from '@angular/common/http';
import {
  HttpTestingController,
  provideHttpClientTesting,
} from '@angular/common/http/testing';
import { ApplicationInitStatus, signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import type { SettingsOut } from '../../api/client';
import { provideApiClient } from '../../core/api-client';
import type { StatusFrame } from '../../core/live/frames';
import { LiveState } from '../../core/live/live-state';
import { SettingsList } from './settings-list';
import { SettingsPage } from './settings-page';

const fullSettings = (extra: Partial<SettingsOut> = {}): SettingsOut => ({
  libraryRoot: '/music/library',
  stateDir: '/music/state',
  musicXmlPath: '/music/Library.xml',
  bindHost: '127.0.0.1',
  appleRelocationVerified: false,
  jobHistoryLimit: 500,
  paths: {
    config: '/music/state/config.yaml',
    beetsDb: '/music/state/beets.db',
    apolloDb: '/music/state/apollo.db',
    backups: '/music/state/backups',
    logs: '/music/state/logs',
    inbox: '/music/state/inbox',
    trash: '/music/state/trash',
    cache: '/music/state/cache',
    work: '/music/state/work',
    reports: '/music/state/reports',
  },
  pathTemplate: '$albumartist/$album/$track $title',
  ...extra,
});

const status: StatusFrame = {
  version: '1.2.3',
  libraryRoot: '/music/library',
  tracks: 1204,
  errors: 0,
  health: 'ok',
  worker: { state: 'running', held: 0 },
  tools: {},
  capabilities: {},
};

const fake = { status: signal<StatusFrame | null>(status) };

const isSettings = (r: { method: string; url: string }) =>
  r.method === 'GET' && r.url.endsWith('/v1/settings');

describe('settings list', () => {
  let http: HttpTestingController;

  beforeEach(async () => {
    TestBed.configureTestingModule({
      providers: [
        provideRouter([]),
        provideHttpClient(),
        provideHttpClientTesting(),
        ...provideApiClient(),
        { provide: LiveState, useValue: fake },
      ],
    });
    await TestBed.inject(ApplicationInitStatus).donePromise;
    http = TestBed.inject(HttpTestingController);
  });

  afterEach(() => http.verify());

  const settle = async (fixture: ComponentFixture<unknown>) => {
    for (let i = 0; i < 4; i++) {
      fixture.detectChanges();
      await fixture.whenStable();
    }
  };
  const request = async (fixture: ComponentFixture<unknown>) => {
    fixture.detectChanges();
    await new Promise((r) => setTimeout(r));
    return http.expectOne(isSettings);
  };
  const el = (fixture: ComponentFixture<unknown>) =>
    fixture.nativeElement as HTMLElement;
  const cells = (fixture: ComponentFixture<unknown>, id: string) =>
    [
      ...el(fixture).querySelectorAll(
        `[data-testid="${id}"] th, [data-testid="${id}"] td`,
      ),
    ].map((c) => c.textContent?.trim());

  it('S12.3.2: lists settings', async () => {
    const fixture = TestBed.createComponent(SettingsList);
    const req = await request(fixture);
    expect(el(fixture).textContent?.trim()).toBe('Settings');

    req.flush(fullSettings());
    await settle(fixture);
    const rows: [string, string, string, string][] = [
      [
        'libraryRoot',
        'Library folder',
        '/music/library',
        'APOLLO_LIBRARY_ROOT',
      ],
      ['stateDir', 'State folder', '/music/state', 'APOLLO_STATE_DIR'],
      [
        'musicXmlPath',
        'Music library XML',
        '/music/Library.xml',
        'APOLLO_MUSIC_XML_PATH',
      ],
      ['bindHost', 'Bind address', '127.0.0.1', 'APOLLO_BIND_HOST'],
      [
        'appleRelocationVerified',
        'Apple relocation verified',
        'No',
        'APOLLO_APPLE_RELOCATION_VERIFIED',
      ],
      [
        'jobHistoryLimit',
        'Jobs kept in history',
        '500',
        'APOLLO_JOB_HISTORY_LIMIT',
      ],
    ];
    for (const [id, ...row] of rows) {
      expect(cells(fixture, `setting-${id}`)).toEqual(row);
    }
    const paths = [
      ['config', 'Beets configuration'],
      ['beetsDb', 'Beets database'],
      ['apolloDb', 'Apollo database'],
      ['backups', 'Database backups'],
      ['logs', 'Logs'],
      ['inbox', 'Inbox'],
      ['trash', 'Trash'],
      ['cache', 'Cache'],
      ['work', 'Work'],
      ['reports', 'Reports'],
    ] as const;
    expect(
      [...el(fixture).querySelectorAll('[data-testid^="path-"]')].map((row) =>
        row.getAttribute('data-testid'),
      ),
    ).toEqual(paths.map(([id]) => `path-${id}`));
    for (const [id, name] of paths) {
      expect(cells(fixture, `path-${id}`)).toEqual([
        name,
        fullSettings().paths[id],
      ]);
    }
    const text = el(fixture).textContent?.replace(/\s+/g, ' ');
    for (const line of [
      'Change these in .env and restart apollo.',
      'Folders and files',
      'These sit in the state folder.',
      'File path template',
      '$albumartist/$album/$track $title',
    ]) {
      expect(text).toContain(line);
    }
    expect(
      el(fixture).querySelectorAll('input, select, textarea, button'),
    ).toHaveLength(0);

    const unset = TestBed.createComponent(SettingsList);
    (await request(unset)).flush(fullSettings({ musicXmlPath: null }));
    await settle(unset);
    expect(cells(unset, 'setting-musicXmlPath')[1]).toBe('—');
  });

  it('S12.3.2: error', async () => {
    const fixture = TestBed.createComponent(SettingsPage);
    (await request(fixture)).flush(
      {
        type: 'about:blank',
        title: 'Internal Server Error',
        status: 500,
        detail: 'No settings',
      },
      {
        status: 500,
        statusText: 'Server Error',
        headers: { 'Content-Type': 'application/problem+json' },
      },
    );
    await settle(fixture);
    expect(el(fixture).textContent).toContain('Could not load the settings');
    expect(el(fixture).textContent).toContain('No settings');
    expect(
      el(fixture).querySelector('app-system-status [data-testid="health"]'),
    ).not.toBeNull();
  });

  const loaded = async () => {
    const fixture = TestBed.createComponent(SettingsList);
    (await request(fixture)).flush(fullSettings());
    await settle(fixture);
    return fixture;
  };

  it('S12.3.3: cards (settings)', async () => {
    const fixture = await loaded();
    expect(
      [...el(fixture).querySelectorAll('h3')].map((h) => h.textContent?.trim()),
    ).toEqual(['Configuration', 'Folders and files', 'File path template']);
    expect(el(fixture).querySelectorAll('app-settings-card h3')).toHaveLength(
      3,
    );
  });

  it('S12.3.3: tables (settings)', async () => {
    const fixture = await loaded();
    const tables = [...el(fixture).querySelectorAll('table')];
    expect(tables).toHaveLength(2);
    for (const table of tables) {
      expect(table.classList).toContain('apollo-table');
      expect(table.closest('app-settings-card')).not.toBeNull();
    }
  });
});
