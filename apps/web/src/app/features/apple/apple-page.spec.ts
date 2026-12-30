import { provideHttpClient } from '@angular/common/http';
import { Dialog } from '@angular/cdk/dialog';
import {
  HttpTestingController,
  provideHttpClientTesting,
  TestRequest,
} from '@angular/common/http/testing';
import { ApplicationInitStatus, signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { injectInvalidation } from '@rn-forge/ng/core';
import { provideRnfToasts, RnfToasts } from '@rn-forge/ng-tailwind';
import type { AppleStatOut, AppleStatusOut } from '../../api/client';
import { provideApiClient } from '../../core/api-client';
import type { JobFrame } from '../../core/live/frames';
import { LiveState } from '../../core/live/live-state';
import { ApiUndoAdapter } from '../../domain/dry-run/api-undo-adapter';
import { UNDO_ADAPTER } from '../../domain/dry-run/dry-run-flow';
import { BUILT_SECTIONS } from '../../shell/navigation';
import { ApplePage } from './apple-page';

const appleStatus = (extra: Partial<AppleStatusOut> = {}): AppleStatusOut => ({
  icloudSyncLibrary: null,
  musicRunning: false,
  relocationMode: 'export-reimport',
  relocationVerified: false,
  statsImportedAt: null,
  statsSourcePath: null,
  statsTrackCount: 0,
  xmlAvailable: false,
  xmlPath: null,
  ...extra,
});

const imported = appleStatus({
  icloudSyncLibrary: false,
  musicRunning: true,
  statsImportedAt: '2026-12-20T12:00:00Z',
  statsTrackCount: 1204,
  xmlAvailable: true,
  xmlPath: '/music/Library.xml',
});

const stat = (extra: Partial<AppleStatOut> = {}): AppleStatOut => ({
  lastPlayed: '2026-12-01T12:00:00Z',
  loved: true,
  path: '/music/a.flac',
  playCount: 1234,
  rating: 80,
  skipCount: 2,
  title: 'First',
  ...extra,
});

const fake = { lastFrames: signal(new Map<string, JobFrame>()) };

const at = (path: string) => (r: { url: string }) =>
  r.url.split('?')[0].endsWith(path);

const param = (req: TestRequest, name: string) =>
  new URL(req.request.urlWithParams, 'http://apollo.local').searchParams.get(
    name,
  );

describe('apple page', () => {
  let http: HttpTestingController;
  let fixture: ComponentFixture<ApplePage>;

  beforeAll(() => {
    HTMLElement.prototype.scrollTo ??= () => undefined;
  });

  beforeEach(async () => {
    fake.lastFrames.set(new Map());
    TestBed.configureTestingModule({
      providers: [
        provideRouter([]),
        provideHttpClient(),
        provideHttpClientTesting(),
        ...provideApiClient(),
        provideRnfToasts({ closeLabel: 'Dismiss' }),
        { provide: LiveState, useValue: fake },
        { provide: UNDO_ADAPTER, useClass: ApiUndoAdapter },
      ],
    });
    await TestBed.inject(ApplicationInitStatus).donePromise;
    http = TestBed.inject(HttpTestingController);
  });

  afterEach(() => {
    TestBed.inject(Dialog).closeAll();
    http.verify();
  });

  const settle = async () => {
    for (let i = 0; i < 4; i++) {
      fixture.detectChanges();
      await fixture.whenStable();
    }
  };
  const request = async (path: string) => {
    fixture.detectChanges();
    await new Promise((r) => setTimeout(r));
    return http.expectOne(at(path));
  };
  const answer = async (path: string, body: object) => {
    const req = await request(path);
    req.flush(body);
    await settle();
    return req;
  };
  const mount = async (status: AppleStatusOut) => {
    fixture = TestBed.createComponent(ApplePage);
    await answer('/v1/apple/status', status);
  };
  const page = (items: AppleStatOut[]) => ({
    items,
    nextPageToken: null,
    totalSize: items.length,
  });
  const el = () => fixture.nativeElement as HTMLElement;
  const text = () => el().textContent?.replace(/\s+/g, ' ');
  const button = (name: string) =>
    [...el().querySelectorAll('button')].find(
      (b) => b.textContent?.trim() === name,
    ) as HTMLButtonElement;
  const facts = () =>
    [...el().querySelectorAll('dl > div')].map((d) => [
      d.querySelector('dt')?.textContent?.trim(),
      d.querySelector('dd')?.textContent?.trim(),
    ]);
  const cells = () =>
    [...el().querySelectorAll('[role=row][data-row-index]')].map((row) =>
      [...row.querySelectorAll('[role=gridcell]')].map((c) =>
        c.textContent?.trim(),
      ),
    );

  it('S13.5.2: status', async () => {
    await mount(appleStatus());
    expect(facts()).toEqual([
      ['Music.app running', 'No'],
      ['iCloud Sync Library', 'Unknown'],
      ['Relocation mode', 'export-reimport'],
      ['XML export', 'not configured'],
      ['Statistics imported', 'never'],
      ['Tracks in export', '0'],
    ]);
    expect(text()).toContain('No Music.app export configured');
    expect(text()).toContain('Set APOLLO_MUSIC_XML_PATH');
    expect(text()).not.toContain('Imported statistics');
    expect(BUILT_SECTIONS.flatMap((s) => s.items).map((i) => i.href)).toContain(
      '/apple',
    );

    await mount(
      appleStatus({
        icloudSyncLibrary: true,
        musicRunning: true,
        xmlPath: '/music/Library.xml',
      }),
    );
    expect(facts().slice(0, 4)).toEqual([
      ['Music.app running', 'Yes'],
      ['iCloud Sync Library', 'On'],
      ['Relocation mode', 'export-reimport'],
      ['XML export', '/music/Library.xml (missing)'],
    ]);
    expect(text()).not.toContain('No Music.app export configured');
  });

  it('S13.5.2: import', async () => {
    await mount(imported);
    await answer('/v1/apple/stats', page([stat()]));

    button('Import statistics').click();
    const post = await request('/v1/apple/import-stats');
    expect(post.request.method).toBe('POST');
    expect(post.request.body).toEqual({});
    expect(button('Import statistics').disabled).toBe(true);
    expect(button('Reconcile paths').disabled).toBe(true);
    post.flush({ jobId: 'j1' }, { status: 202, statusText: 'Accepted' });
    await settle();
    expect(button('Import statistics').disabled).toBe(false);
    const dialog = document.body.querySelector('app-job-dialog');
    expect(dialog?.textContent).toContain('Import statistics');

    fake.lastFrames.set(
      new Map([['j1', { id: 'j1', state: 'succeeded' } as JobFrame]]),
    );
    await settle();
    await answer('/v1/apple/status', { ...imported, statsTrackCount: 1300 });
    await answer('/v1/apple/stats', page([stat({ title: 'Second' })]));
    expect(facts()[5]).toEqual(['Tracks in export', '1,300']);
    expect(cells()[0][0]).toBe('Second');
    [...(dialog?.querySelectorAll('button') ?? [])]
      .find((b) => b.textContent?.trim() === 'Close')
      ?.click();
  });

  it('S13.5.2: columns', async () => {
    await mount(imported);
    const played = await answer(
      '/v1/apple/stats',
      page([
        stat(),
        stat({
          path: '/music/b.flac',
          title: 'Unrated',
          loved: false,
          rating: null,
          lastPlayed: null,
        }),
      ]),
    );
    expect(param(played, 'view')).toBe('played');
    expect(param(played, 'sort')).toBe('playCount');
    expect(param(played, 'descending')).toBe('true');
    expect(cells()).toEqual([
      ['First', '1,234', '♥ 80', '2', 'Dec 1, 2026'],
      ['Unrated', '1,234', '—', '2', '—'],
    ]);
    expect(text()).toContain(
      'Source: Music.app export · imported Dec 20, 2026',
    );

    for (const [name, key] of [
      ['Plays', 'playCount'],
      ['Rating', 'rating'],
      ['Skips', 'skipCount'],
      ['Last played', 'lastPlayed'],
    ]) {
      const header = [...el().querySelectorAll('[role=columnheader]')].find(
        (h) => h.textContent?.trim() === name,
      ) as HTMLElement;
      (header.querySelector('button') as HTMLButtonElement).click();
      const sorted = await answer('/v1/apple/stats', page([stat()]));
      expect(param(sorted, 'sort'), name).toBe(key);
    }
    expect(
      [...el().querySelectorAll('[role=columnheader]')]
        .find((h) => h.textContent?.trim() === 'Track')
        ?.querySelector('button'),
    ).toBeNull();

    const loved = [
      ...el().querySelectorAll('rnf-segmented-control label'),
    ].find((l) => l.textContent?.trim() === 'Most loved');
    loved?.querySelector('input')?.click();
    const req = await answer('/v1/apple/stats', page([]));
    expect(req.request.urlWithParams).toContain('sort=rating&descending=true');
    expect(param(req, 'view')).toBe('loved');
    expect(text()).toContain('No tracks here');
  });

  it('S13.5.2: reconcile', async () => {
    await mount(appleStatus());
    button('Reconcile paths').click();
    const paths = (name: string) =>
      Array.from({ length: 30 }, (_, i) => `/music/${name}${i}.flac`);
    await answer('/v1/apple/reconcile', {
      matched: 1200,
      missingFromMusic: paths('apollo'),
      missingFromMusicCount: 30,
      missingFromApollo: paths('music'),
      missingFromApolloCount: 31,
    });
    expect(text()).toContain(
      '1,200 matched · 30 only in apollo · 31 only in Music.app',
    );
    expect(text()).toContain('Indexed by apollo, absent from Music.app');
    expect(text()).toContain('In Music.app, not indexed by apollo');
    const lists = [...el().querySelectorAll('ul')].map((list) =>
      [...list.querySelectorAll('li')].map((li) => li.textContent?.trim()),
    );
    expect(lists).toEqual([
      paths('apollo').slice(0, 25),
      paths('music').slice(0, 25),
    ]);
  });

  it('S13.6.1: import', async () => {
    await mount(appleStatus());
    const invalidate = vi.spyOn(
      TestBed.runInInjectionContext(() => injectInvalidation()),
      'invalidate',
    );
    const dialog = (selector: string, label: string) =>
      [
        ...document.body.querySelectorAll<HTMLButtonElement>(
          `${selector} button`,
        ),
      ].find((b) => b.textContent?.trim() === label) as HTMLButtonElement;
    const toasts = () => TestBed.inject(RnfToasts).toasts();
    const url = '/v1/apple/import-playlists';

    button('Import playlists').click();
    (await request(url)).flush(
      { title: 'Music XML export x was not found' },
      { status: 404, statusText: 'Not Found' },
    );
    await new Promise((r) => setTimeout(r));
    await settle();
    expect(toasts().slice(-1)[0].options.tone).toBe('danger');

    button('Import playlists').click();
    const preview = await request(url);
    expect(preview.request.body).toEqual({ dryRun: true });
    preview.flush({
      items: [
        {
          id: 0,
          path: 'Playlist: Mix',
          before: { tracks: null },
          after: { tracks: 2 },
          relocation: null,
        },
      ],
      refusals: [],
      affected: 1,
      truncated: false,
      planToken: 't1',
    });
    await settle();
    expect(document.body.textContent).toContain('1 playlist will change');
    dialog('app-dry-run-dialog', 'Apply').click();
    const apply = await request(url);
    expect(apply.request.body).toEqual({ dryRun: false, planToken: 't1' });
    apply.flush({ jobId: 'j1' }, { status: 202, statusText: 'Accepted' });
    await settle();
    expect(
      document.body.querySelector('app-job-dialog')?.textContent,
    ).toContain('Import playlists');
    dialog('app-job-dialog', 'Close').click();

    fake.lastFrames.set(
      new Map([['j1', { id: 'j1', state: 'succeeded' } as JobFrame]]),
    );
    await settle();
    await answer('/v1/jobs/j1', {
      id: 'j1',
      state: 'succeeded',
      result: {
        batchId: 'b1',
        imported: 2,
        created: 1,
        overwritten: 1,
        unmatched: 3,
      },
    });
    const toast = toasts().slice(-1)[0].options;
    expect(toast.message).toBe('Imported 2 playlists · 3 tracks unmatched');
    expect(toast.action?.label).toBe('Undo');
    expect(invalidate).toHaveBeenCalledWith('playlists', 'audit');

    toast.action!.run();
    const undo = await request('/v1/audit/batches/b1/undo');
    expect(undo.request.body).toEqual({ dryRun: true });
    undo.flush({
      items: [],
      refusals: [],
      affected: 0,
      truncated: false,
      planToken: 'u1',
    });
    await settle();
    dialog('app-dry-run-dialog', 'Close').click();
    await settle();
  });
});
