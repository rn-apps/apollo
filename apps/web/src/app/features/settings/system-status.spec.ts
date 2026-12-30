import { provideHttpClient } from '@angular/common/http';
import {
  HttpTestingController,
  provideHttpClientTesting,
} from '@angular/common/http/testing';
import { ApplicationInitStatus, signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import type { StatusOut } from '../../api/client';
import { provideApiClient } from '../../core/api-client';
import type { StatusFrame } from '../../core/live/frames';
import { LiveState } from '../../core/live/live-state';
import { SettingsPage } from './settings-page';
import { SystemStatus } from './system-status';

const fullStatus = (extra: Partial<StatusOut> = {}): StatusOut => ({
  version: '1.2.3',
  libraryRoot: '/music/library',
  tracks: 1204,
  errors: 7,
  health: 'degraded',
  worker: { state: 'running', held: 0 },
  tools: {
    ffmpeg: { available: true, version: '7.1' },
    'yt-dlp': { available: false, version: null },
  },
  checks: {
    id3v24Enforced: true,
    libraryRootWritable: true,
    icloudSyncLibrary: null,
    detectedAt: new Date(Date.now() - 5 * 60_000).toISOString(),
  },
  capabilities: {
    library_mutation: { available: true, reason: null },
    download: { available: false, reason: 'yt-dlp is missing' },
    mystery: { available: true, reason: null },
  },
  ...extra,
});

const fake = { status: signal<StatusFrame | null>(null) };

const isRefresh = (r: { method: string; url: string }) =>
  r.method === 'POST' && r.url.endsWith('/v1/status/refresh');

describe('system status', () => {
  let http: HttpTestingController;

  beforeEach(async () => {
    fake.status.set(fullStatus());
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
  const tick = () => new Promise((r) => setTimeout(r));
  const mount = async () => {
    const fixture = TestBed.createComponent(SystemStatus);
    await settle(fixture);
    return fixture;
  };
  const q = (fixture: ComponentFixture<unknown>, id: string) =>
    (fixture.nativeElement as HTMLElement).querySelector(
      `[data-testid="${id}"]`,
    );
  const text = (fixture: ComponentFixture<unknown>, id: string) =>
    q(fixture, id)?.textContent?.replace(/\s+/g, ' ').trim();
  const cells = (fixture: ComponentFixture<unknown>, id: string) =>
    [...(q(fixture, id)?.querySelectorAll('th, td') ?? [])].map((c) =>
      c.textContent?.trim(),
    );
  const button = (fixture: ComponentFixture<unknown>) =>
    q(fixture, 'refresh') as HTMLButtonElement;
  const refresh = async (fixture: ComponentFixture<unknown>) => {
    button(fixture).click();
    await settle(fixture);
    await tick();
    return http.expectOne(isRefresh);
  };

  it('S12.2.3: shows status', async () => {
    const fixture = await mount();
    expect(text(fixture, 'health')).toBe('Degraded');
    expect(text(fixture, 'version')).toBe('1.2.3');
    expect(text(fixture, 'library-root')).toBe('/music/library');
    expect(text(fixture, 'tracks')).toBe('1,204');
    expect(text(fixture, 'errors')).toBe('7');
    expect(text(fixture, 'check-id3v24')).toBe('Yes');
    expect(text(fixture, 'check-writable')).toBe('Yes');
    expect(text(fixture, 'check-icloud')).toBe('Unknown');
    const all = (fixture.nativeElement as HTMLElement).textContent;
    for (const label of [
      'ID3v2.4 tags',
      'Library folder writable',
      'iCloud Sync Library',
      'Checked 5 min ago',
    ]) {
      expect(all).toContain(label);
    }
    expect(cells(fixture, 'tool-ffmpeg')).toEqual(['ffmpeg', 'Yes', '7.1']);
    expect(cells(fixture, 'tool-yt-dlp')).toEqual(['yt-dlp', 'No', '—']);
    expect(cells(fixture, 'capability-library_mutation')).toEqual([
      'Edit the library',
      'Available',
      '—',
    ]);
    expect(cells(fixture, 'capability-download')).toEqual([
      'Download',
      'Unavailable',
      'yt-dlp is missing',
    ]);
    expect(cells(fixture, 'capability-mystery')).toEqual([
      'mystery',
      'Available',
      '—',
    ]);
    expect(q(fixture, 'status-waiting')).toBeNull();
  });

  it('S12.2.3: live', async () => {
    const fixture = await mount();
    fake.status.set(fullStatus({ health: 'ok', tracks: 1300 }));
    await settle(fixture);
    expect(text(fixture, 'health')).toBe('OK');
    expect(text(fixture, 'tracks')).toBe('1,300');
    http.verify();
  });

  it('S2.9.2: thousands (system status)', async () => {
    fake.status.set(fullStatus({ tracks: 12338, errors: 12338 }));
    const fixture = await mount();
    expect(text(fixture, 'tracks')).toBe('12,338');
    expect(text(fixture, 'errors')).toBe('12,338');
  });

  it('S12.2.3: refresh', async () => {
    const fixture = await mount();
    const first = await refresh(fixture);
    expect(button(fixture).disabled).toBe(true);
    first.flush(fullStatus({ health: 'error' }));
    await settle(fixture);
    expect(text(fixture, 'health')).toBe('Error');
    expect(button(fixture).disabled).toBe(false);

    const second = await refresh(fixture);
    second.flush(
      {
        type: 'about:blank',
        title: 'Internal Server Error',
        status: 500,
        detail: 'The probe failed',
      },
      {
        status: 500,
        statusText: 'Server Error',
        headers: { 'Content-Type': 'application/problem+json' },
      },
    );
    await settle(fixture);
    expect(text(fixture, 'status-error')).toContain('The probe failed');
    expect((fixture.nativeElement as HTMLElement).textContent).toContain(
      'Could not refresh',
    );
    expect(text(fixture, 'health')).toBe('Error');
    expect(button(fixture).disabled).toBe(false);

    const third = await refresh(fixture);
    expect(q(fixture, 'status-error')).toBeNull();
    third.flush(fullStatus());
    await settle(fixture);
  });

  it('S12.2.3: page', async () => {
    const fixture = TestBed.createComponent(SettingsPage);
    fixture.detectChanges();
    await tick();
    const path = '/music/state';
    http
      .expectOne((r) => r.url.endsWith('/v1/settings'))
      .flush({
        libraryRoot: '/music/library',
        stateDir: path,
        musicXmlPath: null,
        bindHost: '127.0.0.1',
        appleRelocationVerified: false,
        jobHistoryLimit: 500,
        paths: {
          config: path,
          beetsDb: path,
          apolloDb: path,
          backups: path,
          logs: path,
          inbox: path,
          trash: path,
          cache: path,
          work: path,
          reports: path,
        },
        pathTemplate: '$title',
      });
    await settle(fixture);
    const el = fixture.nativeElement as HTMLElement;
    expect(el.querySelector('h1')?.textContent?.trim()).toBe('Settings');
    expect(el.querySelectorAll('app-system-status')).toHaveLength(1);
  });

  it('S12.2.3: waiting', async () => {
    fake.status.set(null);
    const fixture = await mount();
    expect(text(fixture, 'status-waiting')).toBe('Waiting for the API');
    expect(q(fixture, 'health')).toBeNull();
    const req = await refresh(fixture);
    req.flush(fullStatus());
    await settle(fixture);
    expect(text(fixture, 'health')).toBe('Degraded');
    expect(q(fixture, 'status-waiting')).toBeNull();
  });

  it('S12.3.3: cards (system)', async () => {
    const fixture = await mount();
    const el = fixture.nativeElement as HTMLElement;
    expect(
      [...el.querySelectorAll('app-page-card h3')].map((h) =>
        h.textContent?.trim(),
      ),
    ).toEqual(['Status', 'Tools', 'Capabilities']);
  });

  it('S12.3.3: tables (system)', async () => {
    const fixture = await mount();
    const tables = [
      ...(fixture.nativeElement as HTMLElement).querySelectorAll('table'),
    ];
    expect(tables).toHaveLength(2);
    for (const table of tables) {
      expect(table.classList).toContain('apollo-table');
      expect(table.closest('app-page-card')).not.toBeNull();
    }
  });

  it('S12.3.3: badges', async () => {
    const fixture = await mount();
    const tone = (id: string) =>
      q(fixture, id)
        ?.querySelector('rnf-status-badge')
        ?.getAttribute('data-tone');
    expect(tone('tool-ffmpeg')).toBe('success');
    expect(tone('tool-yt-dlp')).toBe('warning');
    expect(tone('capability-library_mutation')).toBe('success');
    expect(tone('capability-download')).toBe('warning');
  });

  const settingsPage = async () => {
    const fixture = TestBed.createComponent(SettingsPage);
    fixture.detectChanges();
    await tick();
    http.expectOne((r) => r.url.endsWith('/v1/settings'));
    return fixture.nativeElement as HTMLElement;
  };

  it('S2.9.1: context line (settings)', async () => {
    const el = await settingsPage();
    expect(
      el.querySelector('[data-testid=hero-meta]')?.textContent?.trim(),
    ).toBe('Resolved paths, external tools and what this host can do');
  });

  it('S2.9.1: settings width', async () => {
    const el = await settingsPage();
    const wrapper = el.querySelector('app-system-status')!.parentElement!;
    expect(wrapper.className).not.toMatch(/(^|\s|:)max-w-/);
  });
});
