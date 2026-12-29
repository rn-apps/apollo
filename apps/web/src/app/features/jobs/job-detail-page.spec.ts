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
import type { JobDetail } from '../../api/client';
import { provideApiClient } from '../../core/api-client';
import type { JobFrame, StatusFrame } from '../../core/live/frames';
import { LiveState } from '../../core/live/live-state';
import { JobDetailPage } from './job-detail-page';

const fake = {
  status: signal<StatusFrame | null>(null),
  jobs: signal<ReadonlyMap<string, JobFrame>>(new Map()),
  lastFrames: signal<ReadonlyMap<string, JobFrame>>(new Map()),
};

function detail(id: string, extra: Partial<JobDetail> = {}): JobDetail {
  return {
    id,
    type: 'scan',
    state: 'succeeded',
    progress: 100,
    progressNote: null,
    error: null,
    result: null,
    createdAt: '2026-01-01T00:00:00Z',
    startedAt: null,
    finishedAt: null,
    log: [],
    ...extra,
  };
}

const asFrame = (j: JobDetail, extra: Partial<JobFrame> = {}): JobFrame => ({
  id: j.id,
  type: j.type as JobFrame['type'],
  state: j.state,
  progress: j.progress,
  progressNote: j.progressNote,
  error: j.error,
  createdAt: j.createdAt,
  startedAt: j.startedAt,
  finishedAt: j.finishedAt,
  ...extra,
});

describe('job detail page', () => {
  let http: HttpTestingController;
  let harness: RouterTestingHarness;

  beforeEach(async () => {
    fake.status.set(null);
    fake.jobs.set(new Map());
    fake.lastFrames.set(new Map());
    TestBed.configureTestingModule({
      providers: [
        provideRouter([{ path: 'jobs/:id', component: JobDetailPage }]),
        provideHttpClient(),
        provideHttpClientTesting(),
        ...provideApiClient(),
        { provide: LiveState, useValue: fake },
      ],
    });
    await TestBed.inject(ApplicationInitStatus).donePromise;
    http = TestBed.inject(HttpTestingController);
    harness = await RouterTestingHarness.create();
  });

  afterEach(() => http.verify());

  const tick = () => new Promise((r) => setTimeout(r));
  const settle = async () => {
    for (let i = 0; i < 4; i++) {
      harness.detectChanges();
      await harness.fixture.whenStable();
    }
  };
  const el = () => harness.routeNativeElement as HTMLElement;
  const q = (id: string) => el().querySelector(`[data-testid=${id}]`);
  const open = async (id: string): Promise<TestRequest> => {
    await harness.navigateByUrl(`/jobs/${id}`, JobDetailPage);
    await tick();
    return http.expectOne(
      (r) => r.method === 'GET' && r.url.endsWith(`/v1/jobs/${id}`),
    );
  };

  it('S12.5.2: detail', async () => {
    const req = await open('j1');
    req.flush(
      detail('j1', {
        result: { added: 3 },
        log: [
          { ts: '2026-01-01T00:00:01Z', level: 'info', message: 'first' },
          { ts: '2026-01-01T00:00:02Z', level: 'info', message: 'second' },
        ],
      }),
    );
    await settle();
    expect(
      el().querySelector('app-job-progress[data-variant=full]'),
    ).toBeTruthy();
    expect(q('job-result')?.textContent).toContain('Added');
    expect(q('job-result')?.textContent).toContain('3');
    const lines = [...el().querySelectorAll('[data-testid=job-log-line]')].map(
      (l) => l.textContent ?? '',
    );
    expect(lines).toHaveLength(2);
    expect(lines[0]).toContain('first');
    expect(lines[1]).toContain('second');
    expect(el().querySelector('h1')?.textContent).toContain('scan');

    const req2 = await open('j2');
    req2.flush(detail('j2', { state: 'failed', error: 'disk full' }));
    await settle();
    expect(el().textContent).toContain('disk full');
    expect(q('job-result')).toBeNull();
    expect(q('job-log-empty')).toBeTruthy();
  });

  it('S12.5.2: live and cancel', async () => {
    const running = detail('j1', { state: 'running', progress: 10 });
    (await open('j1')).flush(running);
    await settle();
    fake.lastFrames.set(
      new Map([['j1', asFrame(running, { state: 'running', progress: 60 })]]),
    );
    await settle();
    expect(q('job-progress')?.getAttribute('data-state')).toBe('running');
    expect(
      el().querySelector('rnf-progress-bar progress')?.getAttribute('value'),
    ).toBe('60');
    http.expectNone(() => true);

    const cancel = [...el().querySelectorAll('button')].find((b) =>
      /cancel/i.test(b.textContent ?? ''),
    ) as HTMLButtonElement;
    cancel.click();
    await tick();
    const post = http.expectOne(
      (r) => r.method === 'POST' && r.url.endsWith('/v1/jobs/j1/cancel'),
    );
    post.flush(null, { status: 202, statusText: 'Accepted' });
    await settle();
    fake.lastFrames.set(
      new Map([['j1', asFrame(running, { state: 'cancelled' })]]),
    );
    await settle();
    expect(q('job-progress')?.getAttribute('data-state')).toBe('cancelled');
    expect(
      [...el().querySelectorAll('button')].some((b) =>
        /cancel/i.test(b.textContent ?? ''),
      ),
    ).toBe(false);
  });

  it('S12.5.2: not found', async () => {
    const req = await open('nope');
    req.flush(
      {
        type: '/problems/not-found',
        title: 'Not Found',
        status: 404,
        detail: 'job nope not found',
      },
      {
        status: 404,
        statusText: 'Not Found',
        headers: { 'Content-Type': 'application/problem+json' },
      },
    );
    await settle();
    expect(q('job-error')?.textContent?.trim()).toBe('job nope not found');
    expect(el().querySelector('app-job-progress')).toBeNull();
  });

  const card = (heading: string) =>
    [...el().querySelectorAll('app-page-card')].find(
      (c) => c.querySelector('h2')?.textContent?.trim() === heading,
    ) as HTMLElement | undefined;
  const headings = () =>
    [...el().querySelectorAll('app-page-card h2')].map((h) =>
      h.textContent?.trim(),
    );
  const meta = () => q('job-meta')?.textContent?.replace(/\s+/g, ' ').trim();
  const emit = async (job: JobDetail, extra: Partial<JobFrame>) => {
    fake.lastFrames.set(new Map([[job.id, asFrame(job, extra)]]));
    await settle();
  };
  const show = async (extra: Partial<JobDetail> = {}) => {
    const job = detail('j1', extra);
    (await open('j1')).flush(job);
    await settle();
    return job;
  };
  const times = {
    startedAt: '2026-01-01T00:00:00Z',
    finishedAt: '2026-01-01T00:02:05Z',
  };

  it('S2.9.4: hero', async () => {
    const job = await show({
      state: 'running',
      startedAt: times.startedAt,
    });
    expect(meta()).toBe('Created 2026-01-01');
    await emit(job, { state: 'succeeded', ...times });
    expect(meta()).toBe('Created 2026-01-01 · took 2 min');
    expect(el().querySelector('h1')?.textContent?.trim()).toBe('scan');
    const below = el().querySelector('app-page-hero')?.nextElementSibling;
    expect(below?.querySelector('app-job-progress')).toBeTruthy();
    expect(
      [...(below?.querySelectorAll('*') ?? [])].some(
        (e) => e.textContent?.trim() === 'scan',
      ),
    ).toBe(false);
  });

  it('S2.9.4: cards', async () => {
    await show({ result: { added: 1 } });
    expect(headings()).toEqual(['Progress', 'Result', 'Log']);
  });

  it('S2.9.4: progress', async () => {
    const job = await show({
      state: 'running',
      progress: 10,
      progressNote: '1 of 10',
    });
    const progress = () => card('Progress');
    expect(progress()?.querySelector('rnf-status-badge')).toBeTruthy();
    expect(progress()?.querySelector('rnf-progress-bar')).toBeTruthy();
    expect(progress()?.textContent).toContain('1 of 10');
    expect(progress()?.querySelector('button')?.textContent?.trim()).toBe(
      'Cancel',
    );
    await emit(job, { progress: 60, progressNote: '6 of 10' });
    expect(progress()?.querySelector('progress')?.getAttribute('value')).toBe(
      '60',
    );
    expect(progress()?.textContent).toContain('6 of 10');
  });

  it('S2.9.4: result', async () => {
    await show({ result: { added: 12338, failed: [{ id: 1 }] } });
    expect(q('job-result')?.textContent).toContain('Added');
    expect(q('job-result')?.textContent).toContain('12,338');
    expect(q('job-result')?.querySelector('pre')?.textContent).toBe(
      JSON.stringify([{ id: 1 }], null, 2),
    );

    (await open('j2')).flush(detail('j2', { result: null }));
    await settle();
    expect(card('Log')).toBeTruthy();
    expect(card('Result')).toBeUndefined();

    (await open('j3')).flush(detail('j3', { result: {} }));
    await settle();
    expect(card('Log')).toBeTruthy();
    expect(card('Result')).toBeUndefined();
  });

  it('S2.9.4: error', async () => {
    const once = () => el().textContent?.split('disk full').length;
    const expectFailure = () => {
      expect(once()).toBe(2);
      expect(q('job-failure')).toBe(card('Error'));
      expect(q('job-failure')?.textContent).toContain('disk full');
      expect(q('job-failure')?.classList).toContain('border-danger');
    };
    await show({ state: 'failed', error: 'disk full' });
    expectFailure();

    const running = detail('j2', { state: 'running' });
    (await open('j2')).flush(running);
    await settle();
    expect(q('job-failure')).toBeNull();
    await emit(running, { state: 'failed', error: 'disk full' });
    expectFailure();
  });

  it('S2.9.4: log', async () => {
    await show({
      log: [
        { ts: '2026-01-01T00:00:01Z', level: 'info', message: 'first' },
        { ts: '2026-01-01T00:00:02Z', level: 'ERROR', message: 'second' },
      ],
    });
    const rows = [...el().querySelectorAll('[data-testid=job-log-line]')];
    const cells = rows.map((r) =>
      [...r.querySelectorAll('td')].map((c) => c.textContent?.trim()),
    );
    expect(cells).toHaveLength(2);
    expect(cells[0][0]).toMatch(/^\d{2}:\d{2}:\d{2}$/);
    expect(cells[0].slice(1)).toEqual(['info', 'first']);
    expect(cells[1].slice(1)).toEqual(['ERROR', 'second']);
    expect(rows[1].querySelectorAll('td')[1].classList).toContain(
      'text-danger',
    );
    expect(rows[0].querySelectorAll('td')[1].classList).not.toContain(
      'text-danger',
    );

    (await open('j2')).flush(detail('j2'));
    await settle();
    expect(
      card('Log')?.querySelector('[data-testid=job-log-empty]')?.textContent,
    ).toContain('No log lines');
  });

  it('S9.2.1: entries', async () => {
    const entry = (
      title: string,
      path: string | null,
      error: string | null,
    ) => ({
      url: `https://example.com/watch/${title}`,
      title,
      state: error === null ? 'succeeded' : 'failed',
      path,
      error,
    });
    await show({
      type: 'download',
      result: {
        folder: 'j1',
        downloaded: 1,
        playlistTitle: 'Mix',
        entries: [entry('one', 'j1/one.mp3', null), entry('two', null, 'boom')],
      },
    });
    expect(headings()).toEqual(['Progress', 'Result', 'Entries', 'Log']);
    const table = q('job-entries') as HTMLElement;
    expect(
      [...table.querySelectorAll('th')].map((h) => h.textContent?.trim()),
    ).toEqual(['Title', 'State', 'File or error']);
    const rows = [...table.querySelectorAll('tbody tr')];
    const cells = rows.map((r) =>
      [...r.querySelectorAll('td')].map((c) => c.textContent?.trim()),
    );
    expect(cells).toEqual([
      ['one', 'Succeeded', 'j1/one.mp3'],
      ['two', 'Failed', 'boom'],
    ]);
    expect(rows[1].querySelectorAll('td')[1].classList).toContain(
      'text-danger',
    );
    expect(q('job-result')?.textContent).toContain('Mix');
    expect(q('job-result')?.textContent).not.toContain('Entries');
    expect(q('job-result')?.querySelector('pre')).toBeNull();
  });

  it('S14.3.1: job link', async () => {
    await show({ type: 'bulk_edit' });
    const link = () =>
      [...el().querySelectorAll('a')].find(
        (a) => a.textContent?.trim() === 'Changes',
      );
    expect(link()?.getAttribute('href')).toBe('/history?job=j1');

    (await open('j2')).flush(detail('j2', { type: 'download' }));
    await settle();
    expect(link()).toBeUndefined();
  });
});
