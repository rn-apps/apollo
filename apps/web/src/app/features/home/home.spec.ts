import { provideHttpClient } from '@angular/common/http';
import {
  HttpTestingController,
  provideHttpClientTesting,
} from '@angular/common/http/testing';
import { ApplicationInitStatus, signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import { Invalidation } from '@rn-forge/ng/core';
import { provideRnfToasts, RnfToasts } from '@rn-forge/ng-tailwind';
import type { DashboardResponse } from '../../api/client';
import { provideApiClient } from '../../core/api-client';
import type { JobFrame, StatusFrame } from '../../core/live/frames';
import { LiveState } from '../../core/live/live-state';
import { Home } from './home';

const fake = {
  status: signal<StatusFrame | null>(null),
  jobs: signal<ReadonlyMap<string, JobFrame>>(new Map()),
  connection: signal<'open' | 'reconnecting' | 'closed'>('open'),
  lastFrames: signal<ReadonlyMap<string, JobFrame>>(new Map()),
};

const hoursAgo = (h: number) =>
  new Date(Date.now() - h * 3600 * 1000).toISOString();

const dashboard = (
  extra: Partial<DashboardResponse> = {},
): DashboardResponse => ({
  totals: {
    tracks: 1200,
    albums: 90,
    artists: 45,
    durationSeconds: 90000,
    avgDurationSeconds: 215,
    bytes: 1200 * 1048576,
    avgBitrate: 320400,
    addedLast7d: 12,
    formats: { FLAC: 900, MP3: 300 },
  },
  attention: {
    failingChecks: 5,
    byRule: { 'missing-tags': 3, 'path-mismatch': 2, audio: 0 },
    checkedAt: hoursAgo(2),
    staleChecks: 4,
    inboxStaged: 7,
  },
  recentlyAdded: [
    { id: 1, path: 'a.mp3', title: 'Hua', artist: 'Ann' },
    { id: 2, path: 'b.mp3', hasArtwork: false },
  ],
  genres: [
    { value: 'Filmi', count: 40 },
    { value: 'Rock', count: 10 },
  ],
  recentJobs: [
    {
      id: 'j1',
      type: 'scan',
      state: 'succeeded',
      progress: 100,
      progressNote: null,
      error: null,
      result: null,
      createdAt: hoursAgo(3),
      startedAt: null,
      finishedAt: null,
    },
  ],
  recentBatches: [
    {
      batchId: 'b1',
      op: 'tag_write',
      count: 3,
      at: hoursAgo(4),
      undone: false,
    },
    { batchId: 'b2', op: 'relocate', count: 1, at: hoursAgo(5), undone: true },
  ] as DashboardResponse['recentBatches'],
  apple: {
    importedAt: hoursAgo(6),
    mostPlayed: [
      {
        path: 'a.mp3',
        title: 'Played',
        playCount: 31,
        rating: null,
        loved: false,
      },
    ],
    mostLoved: [
      { path: 'b.mp3', title: 'Loved', playCount: 2, rating: 5, loved: true },
    ],
  },
  ...extra,
});

const bare = () =>
  dashboard({
    recentlyAdded: [],
    genres: [],
    recentJobs: [],
    recentBatches: [],
    apple: { importedAt: null, mostPlayed: [], mostLoved: [] },
  });

describe('Home', () => {
  let http: HttpTestingController;

  beforeEach(async () => {
    fake.status.set(null);
    fake.jobs.set(new Map());
    fake.lastFrames.set(new Map());
    TestBed.configureTestingModule({
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        ...provideApiClient(),
        provideRouter([]),
        { provide: LiveState, useValue: fake },
        provideRnfToasts({ closeLabel: 'Dismiss' }),
      ],
    });
    await TestBed.inject(ApplicationInitStatus).donePromise;
    http = TestBed.inject(HttpTestingController);
  });

  afterEach(() => http.verify());

  const settle = async (fixture: ComponentFixture<Home>) => {
    for (let i = 0; i < 3; i++) {
      fixture.detectChanges();
      await new Promise((resolve) => setTimeout(resolve));
      await fixture.whenStable();
    }
    fixture.detectChanges();
  };

  const create = async () => {
    const fixture = TestBed.createComponent(Home);
    await settle(fixture);
    return { fixture, el: fixture.nativeElement as HTMLElement };
  };

  const open = async (body = dashboard()) => {
    const page = await create();
    http.expectOne('/v1/dashboard').flush(body);
    await settle(page.fixture);
    return page;
  };

  // The compiler drops the whitespace between elements, so join the text nodes.
  const text = (root: Element | null | undefined) => {
    if (!root) return '';
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    const parts: string[] = [];
    while (walker.nextNode()) parts.push(walker.currentNode.textContent ?? '');
    return parts.join(' ').replace(/\s+/g, ' ').trim();
  };
  const section = (el: Element, id: string) =>
    el.querySelector<HTMLElement>(`[data-testid=${id}]`)!;
  const href = (a: Element | null | undefined) =>
    decodeURIComponent(a?.getAttribute('href') ?? '');
  const hrefs = (root: Element) =>
    Array.from(root.querySelectorAll('a')).map(href);
  const link = (root: Element, label: string) =>
    Array.from(root.querySelectorAll('a')).find((a) => text(a) === label);
  const button = (root: Element, label: string) =>
    Array.from(root.querySelectorAll('button')).find((b) => text(b) === label)!;

  it('S12.1.2: vitals', async () => {
    const { fixture, el } = await create();
    expect(text(el.querySelector('h1'))).toBe('Your library');
    expect(text(el.querySelector('[data-testid=hero-meta]'))).toBe('Loading…');
    http.expectOne('/v1/dashboard').flush(dashboard());
    await settle(fixture);
    expect(text(el.querySelector('[data-testid=hero-meta]'))).toBe(
      '1,200 tracks · 90 albums · last validated 2 h ago',
    );
    const figure = (id: string) => text(section(el, `vital-${id}`));
    expect(figure('tracks')).toBe('Tracks 1,200 +12 this week');
    expect(figure('albums')).toBe('Albums 90 45 artists');
    expect(figure('duration')).toBe('Duration 1d 01h avg 3:35');
    expect(figure('disk')).toBe('On disk 1.2 GB avg 1.0 MB');
    expect(figure('lossless')).toBe('Lossless 75% 900 FLAC · 300 MP3');
    expect(figure('bitrate')).toBe('Avg bitrate 320k across 1,200 files');
    expect(href(section(el, 'vital-tracks'))).toBe('/library');
    expect(href(section(el, 'vital-albums'))).toBe('/albums');

    TestBed.inject(Invalidation).invalidate('playlists');
    await settle(fixture);
    http.expectNone('/v1/dashboard');
    for (const key of ['tracks', 'audit', 'inbox', 'errors']) {
      TestBed.inject(Invalidation).invalidate(key);
      await settle(fixture);
      http.expectOne('/v1/dashboard').flush(bare());
      await settle(fixture);
    }
  });

  it('S12.1.2: attention', async () => {
    const { fixture, el } = await open();
    const attention = () => section(el, 'attention');
    expect(href(link(attention(), 'Errors →'))).toBe('/errors');
    const cards = () =>
      Array.from(
        attention().querySelectorAll('[data-testid=attention-card]'),
      ).map((card) => [text(card), href(card)]);
    expect(cards()).toEqual([
      [
        '5 Tracks failing checks 3 missing tags · 2 path mismatch Fix',
        '/errors',
      ],
      ['7 Files staged in inbox awaiting promotion Review', '/inbox'],
      ['4 Stale validations not checked yet Re-check', '/errors'],
    ]);

    const reload = async (
      attentionOut: Partial<DashboardResponse['attention']>,
    ) => {
      TestBed.inject(Invalidation).invalidate('errors');
      await settle(fixture);
      const body = dashboard();
      http.expectOne('/v1/dashboard').flush({
        ...body,
        attention: { ...body.attention, ...attentionOut },
      });
      await settle(fixture);
    };
    await reload({ failingChecks: 0, staleChecks: 0 });
    expect(cards()).toHaveLength(1);

    await reload({ failingChecks: 0, staleChecks: 0, inboxStaged: 0 });
    expect(cards()).toEqual([]);
    expect(text(attention())).toContain(
      'All clear — no failing checks, empty inbox, nothing stale. Last validated 2 h ago.',
    );

    await reload({ checkedAt: null });
    expect(cards()).toEqual([]);
    expect(text(attention())).toContain(
      'Not yet validated — run a scan to check tags and audio.',
    );
    expect(text(el.querySelector('[data-testid=hero-meta]'))).toContain(
      'last validated never',
    );
  });

  it('S12.1.2: shelves', async () => {
    const { fixture, el } = await open();
    const recent = () => section(el, 'recent');
    expect(href(link(recent(), 'Tracks →'))).toBe('/library?sort=added-');
    const items = Array.from(recent().querySelectorAll('li a'));
    expect(items.map(text)).toEqual([
      expect.stringContaining('Hua Ann'),
      expect.stringContaining('Untitled Unknown artist'),
    ]);
    expect(items.map(href)).toEqual([
      '/library?item=track:1',
      '/library?item=track:2',
    ]);
    expect(recent().querySelectorAll('app-artwork')).toHaveLength(2);
    const genres = () => section(el, 'distribution');
    expect(hrefs(genres())).toEqual([
      '/library?genre=Filmi',
      '/library?genre=Rock',
    ]);
    const bars = Array.from(
      genres().querySelectorAll<HTMLElement>('[data-testid=genre-bar]'),
    ).map((bar) => bar.style.width);
    expect(bars).toEqual(['100%', '25%']);

    TestBed.inject(Invalidation).invalidate('tracks');
    await settle(fixture);
    http.expectOne('/v1/dashboard').flush(bare());
    await settle(fixture);
    expect(text(recent())).toContain('Nothing indexed yet');
    expect(text(recent())).toContain('Run a scan to populate the library.');
    expect(text(genres())).toContain('No genres indexed yet.');
  });

  it('S12.1.2: activity', async () => {
    const { fixture, el } = await open();
    const activity = () => section(el, 'activity');
    expect(href(link(activity(), 'History →'))).toBe('/history');
    const progress = activity().querySelector('app-job-progress')!;
    expect(progress.getAttribute('data-variant')).toBe('row');
    expect(progress.textContent).toContain('succeeded');
    expect(href(progress.querySelector('a'))).toBe('/jobs/j1');
    expect(text(activity())).toContain('3 h ago');
    expect(
      Array.from(activity().querySelectorAll('[data-testid=batch]')).map(text),
    ).toEqual([
      'tag write · 3 undoable 4 h ago',
      'relocate · 1 undone 5 h ago',
    ]);

    const ranked = (id: string) => text(section(el, id));
    expect(ranked('most-played')).toContain('1 Played 31');
    expect(ranked('most-loved')).toContain('1 Loved ♥ 5');
    for (const id of ['most-played', 'most-loved']) {
      expect(ranked(id)).toContain(
        'Source: Music.app export · imported 6 h ago',
      );
    }

    TestBed.inject(Invalidation).invalidate('audit');
    await settle(fixture);
    http.expectOne('/v1/dashboard').flush(bare());
    await settle(fixture);
    expect(text(activity())).toContain('No activity yet.');
  });

  it('S12.1.2: apple empty', async () => {
    const { el } = await open(bare());
    const apple = section(el, 'apple-empty');
    expect(text(apple)).toContain('No Music.app export imported');
    expect(text(apple)).toContain(
      'Play counts and loved tracks come from a read-only export.',
    );
    expect(href(link(apple, 'Set it up'))).toBe('/apple');
    expect(el.querySelector('[data-testid=most-played]')).toBeNull();
    expect(el.querySelector('[data-testid=most-loved]')).toBeNull();
  });

  it('S12.1.2: actions', async () => {
    fake.status.set({
      capabilities: { library_mutation: { available: true } },
    } as unknown as StatusFrame);
    const { fixture, el } = await open();
    const navigate = vi
      .spyOn(TestBed.inject(Router), 'navigate')
      .mockResolvedValue(true);
    const toasts = TestBed.inject(RnfToasts);
    const last = () => toasts.toasts().slice(-1)[0].options;

    expect(href(link(el, 'Import to inbox'))).toBe('/inbox?action=import');
    expect(href(link(el, 'Download'))).toBe('/inbox?action=download');

    button(el, 'Scan library').click();
    await settle(fixture);
    const scan = http.expectOne('/v1/jobs');
    expect(scan.request.body).toEqual({ type: 'scan' });
    scan.flush({ jobId: 'j8' }, { status: 202, statusText: 'Accepted' });
    await settle(fixture);
    expect(last().message).toBe('Scan started');
    last().action!.run();
    expect(navigate).toHaveBeenLastCalledWith(['/jobs', 'j8']);

    button(el, 'Re-check errors').click();
    await settle(fixture);
    const recheck = http.expectOne('/v1/errors/recheck');
    expect(recheck.request.body).toEqual({ staleOnly: true });
    recheck.flush({ jobId: 'j9' }, { status: 202, statusText: 'Accepted' });
    await settle(fixture);
    expect(last().message).toBe('Re-check queued');
    expect(last().action?.label).toBe('View job');
    last().action!.run();
    expect(navigate).toHaveBeenLastCalledWith(['/jobs', 'j9']);
  });

  it('S12.1.2: error', async () => {
    const { fixture, el } = await create();
    http.expectOne('/v1/dashboard').flush(
      { type: 'about:blank', title: 'Broken', status: 500, detail: 'No index' },
      {
        status: 500,
        statusText: 'Server Error',
        headers: { 'Content-Type': 'application/problem+json' },
      },
    );
    await settle(fixture);
    const block = el.querySelector('rnf-state-block')!;
    expect(text(block)).toContain('Could not load the dashboard');
    expect(text(block)).toContain('No index');
    button(el, 'Retry').click();
    await settle(fixture);
    http.expectOne('/v1/dashboard').flush(dashboard());
    await settle(fixture);
    expect(el.querySelector('rnf-state-block')).toBeNull();
    expect(section(el, 'vital-tracks')).not.toBeNull();
  });
});
