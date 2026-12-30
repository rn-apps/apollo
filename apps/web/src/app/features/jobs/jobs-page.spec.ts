import { Dialog } from '@angular/cdk/dialog';
import { provideHttpClient } from '@angular/common/http';
import {
  HttpTestingController,
  provideHttpClientTesting,
  TestRequest,
} from '@angular/common/http/testing';
import { TestbedHarnessEnvironment } from '@angular/cdk/testing/testbed';
import { ApplicationInitStatus, signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { provideRnForgeCoreConfig } from '@rn-forge/ng/core';
import { ColumnManagerHarness } from '@rn-forge/ng-tailwind/testing';
import type { JobOut } from '../../api/client';
import { provideApiClient } from '../../core/api-client';
import type { JobFrame, StatusFrame } from '../../core/live/frames';
import { LiveState } from '../../core/live/live-state';
import { JobsPage } from './jobs-page';

const defaultStatus = (): StatusFrame => ({
  worker: { state: 'running', held: 0 },
  capabilities: { library_mutation: { available: true, reason: null } },
});

const fake = {
  status: signal<StatusFrame | null>(defaultStatus()),
  jobs: signal<ReadonlyMap<string, JobFrame>>(new Map()),
  lastFrames: signal<ReadonlyMap<string, JobFrame>>(new Map()),
};

function job(
  id: string,
  type: string,
  createdAt: string,
  extra: Partial<JobOut> = {},
): JobOut {
  return {
    id,
    type,
    state: 'succeeded',
    progress: 100,
    progressNote: null,
    error: null,
    result: null,
    createdAt,
    startedAt: null,
    finishedAt: null,
    ...extra,
  };
}

const j1 = job('j1', 'artwork', '2026-01-01T00:00:01Z');
const j2 = job('j2', 'check', '2026-01-01T00:00:02Z');
const j3 = job('j3', 'scan', '2026-01-01T00:00:03Z');

const asFrame = (j: JobOut, extra: Partial<JobFrame> = {}): JobFrame => ({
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

const isList = (r: { method: string; url: string }) =>
  r.method === 'GET' &&
  r.url.includes('/v1/jobs') &&
  !r.url.includes('/worker');

describe('jobs page', () => {
  let http: HttpTestingController;

  const configure = async () => {
    TestBed.configureTestingModule({
      providers: [
        provideRouter([
          { path: 'jobs', component: JobsPage },
          { path: 'jobs/:id', component: JobsPage },
        ]),
        provideHttpClient(),
        provideHttpClientTesting(),
        ...provideApiClient(),
        provideRnForgeCoreConfig({ appName: 'apollo' }),
        { provide: LiveState, useValue: fake },
      ],
    });
    await TestBed.inject(ApplicationInitStatus).donePromise;
    http = TestBed.inject(HttpTestingController);
  };

  beforeEach(async () => {
    localStorage.clear();
    fake.status.set(defaultStatus());
    fake.jobs.set(new Map());
    fake.lastFrames.set(new Map());
    await configure();
  });

  afterEach(() => http.verify());

  const width = window.innerWidth;
  const setWidth = (value: number) => {
    Object.defineProperty(window, 'innerWidth', {
      configurable: true,
      value,
    });
    window.dispatchEvent(new Event('resize'));
  };
  afterEach(() => setWidth(width));

  const settle = async (fixture: ComponentFixture<unknown>) => {
    for (let i = 0; i < 4; i++) {
      fixture.detectChanges();
      await fixture.whenStable();
    }
  };
  const tick = () => new Promise((r) => setTimeout(r));
  const mount = () => {
    const fixture = TestBed.createComponent(JobsPage);
    (fixture.nativeElement as HTMLElement).style.cssText =
      'height: 400px; display: block';
    fixture.detectChanges();
    return fixture;
  };
  const listRequest = async (
    fixture: ComponentFixture<unknown>,
  ): Promise<TestRequest> => {
    await tick();
    const req = http.expectOne(isList);
    await settle(fixture);
    return req;
  };
  const answer = async (
    fixture: ComponentFixture<unknown>,
    body: { items: JobOut[]; nextPageToken: string | null },
  ) => {
    const req = await listRequest(fixture);
    req.flush(body);
    await settle(fixture);
    return req;
  };
  const el = (fixture: ComponentFixture<unknown>) =>
    fixture.nativeElement as HTMLElement;
  const q = (fixture: ComponentFixture<unknown>, id: string) =>
    el(fixture).querySelector(`[data-testid=${id}]`);
  const text = (fixture: ComponentFixture<unknown>, id: string) =>
    q(fixture, id)?.textContent?.trim();
  const rows = (fixture: ComponentFixture<unknown>) => [
    ...el(fixture).querySelectorAll('[role=row][data-row-index]'),
  ];
  const types = (fixture: ComponentFixture<unknown>) =>
    rows(fixture).map((r) =>
      r.querySelector('[data-testid=job-link]')?.textContent?.trim(),
    );
  const headers = (fixture: ComponentFixture<unknown>) =>
    [...el(fixture).querySelectorAll('[role=columnheader]')].map((h) =>
      h.textContent?.trim(),
    );
  const COLUMNS = [
    'Job',
    'Status',
    'Progress',
    'Outcome',
    'Queued',
    'Started',
    'Took',
  ];
  /** A row's cell under the named column. */
  const cell = (
    fixture: ComponentFixture<unknown>,
    row: number,
    column: string,
  ) =>
    rows(fixture)[row].querySelectorAll('[role=gridcell]')[
      COLUMNS.indexOf(column)
    ] as HTMLElement;
  const cellText = (
    fixture: ComponentFixture<unknown>,
    row: number,
    column: string,
  ) => cell(fixture, row, column)?.textContent?.trim();
  const cancelButton = (within: Element) =>
    [...within.querySelectorAll('button')].find(
      (b) => b.textContent?.trim() === 'Cancel',
    );
  const isGet = (id: string) => (r: { method: string; url: string }) =>
    r.method === 'GET' && r.url.endsWith(`/v1/jobs/${id}`);
  const click = async (fixture: ComponentFixture<unknown>, id: string) => {
    (q(fixture, id) as HTMLButtonElement).click();
    await settle(fixture);
  };
  const scanButton = (fixture: ComponentFixture<unknown>) =>
    q(fixture, 'scan') as HTMLButtonElement;
  const tone = (fixture: ComponentFixture<unknown>) =>
    q(fixture, 'worker-state')?.getAttribute('data-tone');
  const jobMap = (...jobs: [string, JobOut['state']][]) =>
    new Map(
      jobs.map(([id, state]) => [
        id,
        asFrame(job(id, 'check', '2026-01-01T00:00:01Z'), { state }),
      ]),
    );

  it('S12.5.1: lists jobs', async () => {
    const fixture = mount();
    const first = await listRequest(fixture);
    expect(first.request.urlWithParams).toContain('pageSize=50');
    expect(first.request.urlWithParams).not.toContain('pageToken');
    first.flush({ items: [j3, j2], nextPageToken: 't2' });
    await settle(fixture);
    const second = await listRequest(fixture);
    expect(second.request.urlWithParams).toContain('pageToken=t2');
    second.flush({ items: [j1], nextPageToken: null });
    await settle(fixture);
    expect(types(fixture)).toEqual(['scan', 'check', 'artwork']);
  });

  it('S12.5.1: live', async () => {
    const fixture = mount();
    await answer(fixture, { items: [j2, j1], nextPageToken: null });
    fake.lastFrames.set(
      new Map([[j2.id, asFrame(j2, { state: 'running', progress: 70 })]]),
    );
    await settle(fixture);
    const row = rows(fixture)[0];
    expect(
      row
        .querySelector('[data-testid=job-progress]')
        ?.getAttribute('data-state'),
    ).toBe('running');
    expect(
      row.querySelector('rnf-progress-bar progress')?.getAttribute('value'),
    ).toBe('70');
    http.expectNone(isList);

    const j4 = job('j4', 'check', '2026-01-01T00:00:04Z', {
      state: 'pending',
      progress: 0,
    });
    const frames = new Map([
      [j2.id, asFrame(j2, { state: 'running', progress: 70 })],
      [j4.id, asFrame(j4)],
    ]);
    fake.lastFrames.set(frames);
    await settle(fixture);
    const req = await listRequest(fixture);
    expect(req.request.urlWithParams).not.toContain('pageToken');
    req.flush({ items: [j4, j2, j1], nextPageToken: null });
    await settle(fixture);
    expect(rows(fixture)).toHaveLength(3);
    expect(types(fixture)[0]).toBe('check');
    expect(
      rows(fixture)[0]
        .querySelector('[data-testid=job-progress]')
        ?.getAttribute('data-state'),
    ).toBe('pending');

    fake.lastFrames.set(new Map(frames));
    await settle(fixture);
    http.expectNone(isList);

    const old = job('j0', 'scan', '2025-12-31T00:00:00Z');
    fake.lastFrames.set(new Map([...frames, [old.id, asFrame(old)]]));
    await settle(fixture);
    http.expectNone(isList);
  });

  it('S12.5.2: from the list', async () => {
    const fixture = mount();
    await answer(fixture, { items: [j2, j1], nextPageToken: null });
    const links = [
      ...el(fixture).querySelectorAll('[data-testid=job-link]'),
    ].map((a) => a.getAttribute('href'));
    expect(links).toEqual(['/jobs/j2', '/jobs/j1']);
    const router = TestBed.inject(Router);
    const spy = vi.spyOn(router, 'navigate').mockResolvedValue(true);
    const row = el(fixture).querySelector(
      '[role=row][data-row-index]',
    ) as HTMLElement;
    row.click();
    await settle(fixture);
    row.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }),
    );
    await settle(fixture);
    expect(spy).toHaveBeenCalledWith(['/jobs', 'j2']);
  });

  it('S12.5.3: click opens', async () => {
    const fixture = mount();
    const running = job('j1', 'artwork', '2026-01-01T00:00:01Z', {
      state: 'running',
      progress: 40,
    });
    await answer(fixture, { items: [j2, running], nextPageToken: null });
    const router = TestBed.inject(Router);
    const spy = vi.spyOn(router, 'navigate').mockResolvedValue(true);
    const row = el(fixture).querySelectorAll('[role=row][data-row-index]')[1];
    const cells = row.querySelectorAll('[role=gridcell]');
    (cells[cells.length - 1] as HTMLElement).click();
    await settle(fixture);
    expect(spy).toHaveBeenCalledTimes(1);
    expect(spy).toHaveBeenCalledWith(['/jobs', 'j1']);

    [...row.querySelectorAll('button')]
      .find((b) => b.textContent?.trim() === 'Cancel')
      ?.click();
    await tick();
    const cancel = http.expectOne(
      (r) => r.method === 'POST' && r.url.endsWith('/v1/jobs/j1/cancel'),
    );
    cancel.flush(null, { status: 202, statusText: 'Accepted' });
    await settle(fixture);
    expect(spy).toHaveBeenCalledTimes(1);
  });

  it('S12.5.3: link kept', async () => {
    const fixture = mount();
    await answer(fixture, { items: [j2, j1], nextPageToken: null });
    const gridRows = [
      ...el(fixture).querySelectorAll('[role=row][data-row-index]'),
    ];
    expect(gridRows).toHaveLength(2);
    for (const [i, listed] of [j2, j1].entries()) {
      const links = gridRows[i].querySelectorAll('a');
      expect(links).toHaveLength(1);
      expect(links[0].getAttribute('data-testid')).toBe('job-link');
      expect(links[0].textContent?.trim()).toBe(listed.type);
      expect(links[0].getAttribute('href')).toBe(`/jobs/${listed.id}`);
      const cells = gridRows[i].querySelectorAll('[role=gridcell]');
      expect(cells[cells.length - 1].querySelector('a')).toBeNull();
    }
  });

  it('S12.5.1: empty', async () => {
    const fixture = mount();
    await answer(fixture, { items: [], nextPageToken: null });
    expect(text(fixture, 'jobs-empty')).toBe('No jobs yet');
    expect(text(fixture, 'scan')).toBe('Scan library');
  });

  it('S12.5.1: worker', async () => {
    const fixture = mount();
    await answer(fixture, { items: [], nextPageToken: null });
    expect(text(fixture, 'worker-state')).toBe('Idle');
    expect(q(fixture, 'worker-held')).toBeNull();
    expect(q(fixture, 'worker-pause')).not.toBeNull();

    await click(fixture, 'worker-pause');
    await tick();
    const pause = http.expectOne(
      (r) => r.method === 'POST' && r.url.endsWith('/v1/jobs/worker/pause'),
    );
    pause.flush({ state: 'paused', held: 2 });
    await settle(fixture);
    expect(text(fixture, 'worker-state')).toBe('Paused');
    expect(q(fixture, 'worker-held')).toBeNull();
    expect(q(fixture, 'worker-resume')).not.toBeNull();
    expect(q(fixture, 'worker-pause')).toBeNull();

    await click(fixture, 'worker-resume');
    await tick();
    const resume = http.expectOne(
      (r) => r.method === 'POST' && r.url.endsWith('/v1/jobs/worker/resume'),
    );
    resume.flush({ state: 'running', held: 0 });
    await settle(fixture);
    expect(text(fixture, 'worker-state')).toBe('Idle');
    expect(q(fixture, 'worker-held')).toBeNull();

    fake.status.set({
      ...defaultStatus(),
      worker: { state: 'held', held: 1 },
    });
    await settle(fixture);
    expect(text(fixture, 'worker-state')).toBe('1 held');
    expect(q(fixture, 'worker-held')).toBeNull();
    expect(q(fixture, 'worker-resume')).not.toBeNull();
  });

  it('S12.5.4: idle', async () => {
    const fixture = mount();
    await answer(fixture, { items: [], nextPageToken: null });
    expect(text(fixture, 'worker-state')).toBe('Idle');
    expect(tone(fixture)).toBe('neutral');

    fake.jobs.set(jobMap(['a', 'pending']));
    await settle(fixture);
    expect(text(fixture, 'worker-state')).toBe('Idle');
    expect(tone(fixture)).toBe('neutral');
  });

  it('S12.5.4: busy', async () => {
    const fixture = mount();
    await answer(fixture, { items: [], nextPageToken: null });

    fake.jobs.set(jobMap(['a', 'running'], ['p', 'pending']));
    await settle(fixture);
    expect(text(fixture, 'worker-state')).toBe('Running 1 job');
    expect(tone(fixture)).toBe('success');

    fake.jobs.set(jobMap(['a', 'running'], ['b', 'running']));
    await settle(fixture);
    expect(text(fixture, 'worker-state')).toBe('Running 2 jobs');
    expect(tone(fixture)).toBe('success');

    fake.jobs.set(new Map());
    await settle(fixture);
    expect(text(fixture, 'worker-state')).toBe('Idle');
    http.expectNone(() => true);
  });

  it('S12.5.4: paused and held', async () => {
    const fixture = mount();
    await answer(fixture, { items: [], nextPageToken: null });

    fake.jobs.set(jobMap(['a', 'running']));
    fake.status.set({
      ...defaultStatus(),
      worker: { state: 'paused', held: 2 },
    });
    await settle(fixture);
    expect(text(fixture, 'worker-state')).toBe('Paused');
    expect(tone(fixture)).toBe('warning');
    expect(q(fixture, 'worker-held')).toBeNull();

    fake.status.set({
      ...defaultStatus(),
      worker: { state: 'held', held: 3 },
    });
    await settle(fixture);
    expect(text(fixture, 'worker-state')).toBe('3 held');
    expect(tone(fixture)).toBe('info');
    const hero = el(fixture).querySelector('app-page-hero')?.textContent;
    expect(hero?.match(/held/g)).toHaveLength(1);
    expect(q(fixture, 'worker-held')).toBeNull();
  });

  it('S12.5.1: scan library', async () => {
    const fixture = mount();
    await answer(fixture, {
      items: [job('j1', 'check', '2026-01-01T00:00:01Z')],
      nextPageToken: null,
    });
    expect(scanButton(fixture).disabled).toBe(false);

    await click(fixture, 'scan');
    await tick();
    const post = http.expectOne(
      (r) => r.method === 'POST' && r.url.endsWith('/v1/jobs'),
    );
    expect(post.request.body).toEqual({ type: 'scan' });
    expect(scanButton(fixture).disabled).toBe(true);
    post.flush({ jobId: 'j9' }, { status: 202, statusText: 'Accepted' });
    await settle(fixture);

    const j9 = job('j9', 'scan', '2026-01-02T00:00:00Z', {
      state: 'pending',
      progress: 0,
    });
    const reload = await listRequest(fixture);
    expect(reload.request.urlWithParams).not.toContain('pageToken');
    reload.flush({
      items: [j9, job('j1', 'check', '2026-01-01T00:00:01Z')],
      nextPageToken: null,
    });
    await settle(fixture);
    expect(types(fixture)[0]).toBe('scan');
    expect(scanButton(fixture).disabled).toBe(true);

    fake.lastFrames.set(
      new Map([[j9.id, asFrame(j9, { state: 'succeeded', progress: 100 })]]),
    );
    await settle(fixture);
    await tick();
    http.expectOne(isGet('j9')).flush({ ...j9, state: 'succeeded', log: [] });
    await settle(fixture);
    expect(scanButton(fixture).disabled).toBe(false);

    const running = asFrame(job('j8', 'scan', '2026-01-01T00:00:05Z'), {
      state: 'running',
    });
    fake.jobs.set(new Map([[running.id, running]]));
    await settle(fixture);
    expect(scanButton(fixture).disabled).toBe(true);

    fake.jobs.set(new Map());
    const reason = 'The library is on iCloud';
    fake.status.set({
      ...defaultStatus(),
      capabilities: { library_mutation: { available: false, reason } },
    });
    await settle(fixture);
    expect(scanButton(fixture).disabled).toBe(true);
    expect(text(fixture, 'scan-reason')).toBe(reason);
    expect(scanButton(fixture).getAttribute('aria-describedby')).toBe(
      'scan-reason',
    );
    expect(scanButton(fixture).getAttribute('title')).toBe(reason);

    fake.status.set(null);
    await settle(fixture);
    expect(scanButton(fixture).disabled).toBe(true);
    expect(q(fixture, 'scan-reason')).toBeNull();
  });

  it('S2.9.1: context line (jobs)', async () => {
    const fixture = mount();
    await answer(fixture, { items: [], nextPageToken: null });
    expect(text(fixture, 'hero-meta')).toBe(
      'Scans, imports, edits and promotions, newest first',
    );
  });

  it('S2.9.1: hero actions', async () => {
    const fixture = mount();
    await answer(fixture, { items: [], nextPageToken: null });
    const scan = scanButton(fixture);
    for (const id of ['worker-state', 'worker-pause']) {
      expect(
        scan.compareDocumentPosition(q(fixture, id)!) &
          Node.DOCUMENT_POSITION_FOLLOWING,
        id,
      ).toBeTruthy();
    }
  });

  it('S12.5.5: columns', async () => {
    const fixture = mount();
    const running = job('j1', 'artwork', '2026-01-01T00:00:01Z', {
      state: 'running',
      progress: 40,
    });
    await answer(fixture, { items: [j2, running], nextPageToken: null });
    expect(headers(fixture)).toEqual(COLUMNS);
    expect(
      cell(fixture, 0, 'Job').querySelector('[data-testid=job-link]'),
    ).not.toBeNull();
    expect(
      cell(fixture, 0, 'Status')
        .querySelector('rnf-status-badge')
        ?.textContent?.trim(),
    ).toBe('succeeded');
    const bar = (row: number) =>
      cell(fixture, row, 'Progress').querySelector(
        'app-job-progress[data-variant=bar]',
      )!;
    expect(cancelButton(bar(1))).toBeDefined();
    expect(cancelButton(bar(0))).toBeUndefined();
  });

  it('S12.5.5: outcome', async () => {
    const fixture = mount();
    const failed = job('j2', 'check', '2026-01-01T00:00:02Z', {
      state: 'failed',
      error: 'disk full',
    });
    const added = job('j1', 'scan', '2026-01-01T00:00:01Z', {
      result: { added: 3 },
    });
    await answer(fixture, { items: [failed, added], nextPageToken: null });
    expect(cellText(fixture, 0, 'Outcome')).toBe('disk full');
    expect(cellText(fixture, 1, 'Outcome')).toBe('3 added');
  });

  it('S12.5.5: times', async () => {
    const fixture = mount();
    const ago = (minutes: number) =>
      new Date(Date.now() - minutes * 60_000).toISOString();
    const done = job('j2', 'check', ago(5), {
      startedAt: ago(4),
      finishedAt: ago(2),
    });
    const pending = job('j1', 'scan', ago(6), {
      state: 'pending',
      progress: 0,
    });
    await answer(fixture, { items: [done, pending], nextPageToken: null });
    expect(cellText(fixture, 0, 'Queued')).toBe('5 min ago');
    expect(
      cell(fixture, 0, 'Queued').querySelector('span')?.getAttribute('title'),
    ).toBeTruthy();
    expect(cellText(fixture, 0, 'Took')).toBe('2 min');
    expect(cellText(fixture, 1, 'Started')).toBe('—');
    expect(cellText(fixture, 1, 'Took')).toBe('—');
  });

  it('S12.5.5: live', async () => {
    const fixture = mount();
    const startedAt = '2026-01-01T00:00:02Z';
    const running = job('j1', 'artwork', '2026-01-01T00:00:01Z', {
      state: 'running',
      progress: 40,
      startedAt,
    });
    await answer(fixture, { items: [running], nextPageToken: null });
    expect(cellText(fixture, 0, 'Status')).toBe('running');
    expect(cellText(fixture, 0, 'Took')).toBe('—');
    expect(cancelButton(rows(fixture)[0])).toBeDefined();

    const done = asFrame(running, {
      state: 'succeeded',
      progress: 100,
      finishedAt: '2026-01-01T00:02:02Z',
    });
    fake.lastFrames.set(new Map([[done.id, done]]));
    await settle(fixture);
    expect(cellText(fixture, 0, 'Status')).toBe('succeeded');
    expect(cellText(fixture, 0, 'Took')).toBe('2 min');
    expect(cancelButton(rows(fixture)[0])).toBeUndefined();

    await tick();
    http
      .expectOne(isGet('j1'))
      .flush({ ...running, ...done, result: { added: 3 }, log: [] });
    await settle(fixture);
    expect(cellText(fixture, 0, 'Outcome')).toBe('3 added');

    fake.lastFrames.set(new Map([[done.id, done]]));
    await settle(fixture);
    await tick();
    http.expectNone(isGet('j1'));
  });

  it('S12.5.5: phone', async () => {
    setWidth(390);
    const fixture = mount();
    await answer(fixture, { items: [j2, j1], nextPageToken: null });
    expect(headers(fixture)).toEqual(['Job', 'Created']);
    expect(
      rows(fixture)[0].querySelector('app-job-progress[data-variant=row]'),
    ).not.toBeNull();

    setWidth(820);
    await settle(fixture);
    expect(headers(fixture)).toEqual(COLUMNS);
  });

  const managerOf = (fixture: ComponentFixture<unknown>) =>
    TestbedHarnessEnvironment.loader(fixture).getHarness(ColumnManagerHarness);
  const listed = (hidden: string[] = []) =>
    COLUMNS.map((name) => ({ name, visible: !hidden.includes(name) }));
  const managerElement = (fixture: ComponentFixture<unknown>) =>
    el(fixture).querySelector('rnf-grid-column-manager');
  const handles = (fixture: ComponentFixture<unknown>) =>
    el(fixture).querySelectorAll('[role=separator]');
  const mountRows = async () => {
    const fixture = mount();
    await answer(fixture, { items: [j2, j1], nextPageToken: null });
    return fixture;
  };
  const reconfigure = async () => {
    http.verify();
    TestBed.resetTestingModule();
    await configure();
  };

  it('S12.5.6: manager', async () => {
    const fixture = await mountRows();
    const manager = await managerOf(fixture);
    expect(await manager.getColumns()).toEqual(listed());
    expect(await manager.isHideable('Job')).toBe(false);
    expect(await manager.isHideable('Progress')).toBe(false);
    expect(await manager.isHideable('Status')).toBe(true);
    expect(handles(fixture).length).toBeGreaterThan(0);
    expect(el(fixture).querySelector('app-workspace')).toBeNull();

    await manager.toggle('Status');
    await settle(fixture);
    expect(headers(fixture)).not.toContain('Status');

    await manager.moveUp('Outcome');
    await settle(fixture);
    expect(headers(fixture)).toEqual([
      'Job',
      'Outcome',
      'Progress',
      'Queued',
      'Started',
      'Took',
    ]);

    await manager.reset();
    await settle(fixture);
    expect(headers(fixture)).toEqual(COLUMNS);
  });

  it('S12.5.6: remembered', async () => {
    const first = await mountRows();
    await (await managerOf(first)).toggle('Status');
    await settle(first);
    const saved = JSON.parse(
      localStorage.getItem('apollo.columns.jobs') ?? '[]',
    ) as { id: string; visible: boolean }[];
    expect(saved.find((c) => c.id === 'status')?.visible).toBe(false);
    expect(localStorage.getItem('apollo.columns.library')).toBeNull();

    await reconfigure();
    expect(headers(await mountRows())).not.toContain('Status');

    await reconfigure();
    localStorage.setItem(
      'apollo.columns.jobs',
      JSON.stringify([{ id: 'outcome', visible: true, width: '200px' }]),
    );
    const grid = (await mountRows()).nativeElement.querySelector(
      'rnf-grid',
    ) as HTMLElement;
    expect(grid.style.getPropertyValue('--rnf-grid-columns')).toContain(
      '200px',
    );
  });

  it('S12.5.6: phone', async () => {
    const stored = JSON.stringify([
      { id: 'status', visible: false, width: '110px' },
    ]);
    localStorage.setItem('apollo.columns.jobs', stored);
    setWidth(390);
    const fixture = await mountRows();
    expect(headers(fixture)).toEqual(['Job', 'Created']);
    expect(managerElement(fixture)).toBeNull();
    expect(handles(fixture)).toHaveLength(0);
    expect(localStorage.getItem('apollo.columns.jobs')).toBe(stored);

    setWidth(1024);
    await settle(fixture);
    expect(managerElement(fixture)).not.toBeNull();
    expect(headers(fixture)).not.toContain('Status');
    expect(headers(fixture)).toContain('Progress');
  });

  describe('S12.5.7', () => {
    afterEach(() => TestBed.inject(Dialog).closeAll());

    type Fixture = ComponentFixture<unknown>;
    const route = async (url = '/jobs') => {
      const harness = await RouterTestingHarness.create();
      await harness.navigateByUrl(url);
      await settle(harness.fixture);
      return harness.fixture;
    };
    const page = { nextPageToken: null };
    const param = (req: TestRequest, name: string) =>
      new URL(
        req.request.urlWithParams,
        'http://apollo.local',
      ).searchParams.get(name);
    const urlQ = () =>
      TestBed.inject(Router).parseUrl(TestBed.inject(Router).url).queryParams[
        'q'
      ] as string | undefined;
    const form = (fixture: Fixture) =>
      el(fixture).querySelector<HTMLFormElement>('form[role=search]')!;
    const dialog = () =>
      document.body.querySelector<HTMLElement>('[role=dialog]')!;
    const labels = () =>
      [...dialog().querySelectorAll('.rnf-field-label')].map((l) =>
        l.textContent?.trim(),
      );
    const control = <T extends HTMLElement = HTMLInputElement>(label: string) =>
      [...dialog().querySelectorAll('rnf-field')]
        .find(
          (f) =>
            f.querySelector('.rnf-field-label')?.textContent?.trim() === label,
        )!
        .querySelector('input, select') as unknown as T;
    const open = async (fixture: Fixture) => {
      [...form(fixture).querySelectorAll('button')]
        .find((b) => b.textContent?.trim().startsWith('Filters'))!
        .click();
      await settle(fixture);
    };
    const chips = (fixture: Fixture) =>
      el(fixture).querySelector<HTMLElement>('[data-testid=workspace-chips]')!;

    it('S12.5.7: search', async () => {
      const fixture = await route();
      await answer(fixture, { items: [j1], ...page });
      const box = form(fixture).querySelector<HTMLInputElement>('input')!;
      box.value = 'status:failed';
      box.dispatchEvent(new Event('input'));
      form(fixture).dispatchEvent(new Event('submit', { cancelable: true }));
      await settle(fixture);
      const req = await listRequest(fixture);
      expect(urlQ()).toBe('status:failed');
      expect(param(req, 'q')).toBe('status:failed');
      req.flush(
        {
          type: '/problems/invalid-query',
          title: 'Invalid query',
          status: 422,
          detail: 'That filter is not valid',
        },
        {
          status: 422,
          statusText: 'Unprocessable Entity',
          headers: { 'Content-Type': 'application/problem+json' },
        },
      );
      await settle(fixture);
      await tick();
      await settle(fixture);
      expect(
        el(fixture)
          .querySelector('app-search-box rnf-field p.rnf-field-error')
          ?.textContent?.trim(),
      ).toBe('That filter is not valid');
      expect(el(fixture).textContent).not.toContain('Could not load');
    });

    it('S12.5.7: form', async () => {
      const year = new Date().getFullYear();
      const fixture = await route();
      await answer(fixture, { items: [j1], ...page });
      await open(fixture);
      expect(labels()).toEqual([
        'Type',
        'Status',
        'Error',
        'Queued from',
        'Queued to',
      ]);
      const status = control<HTMLSelectElement>('Status');
      status.value = 'failed';
      status.dispatchEvent(new Event('change'));
      await settle(fixture);
      for (const [label, value] of [
        ['Queued from', `${year}-12-01`],
        ['Queued to', `${year}-12-15`],
      ]) {
        const input = control(label);
        input.value = value;
        input.dispatchEvent(new Event('input'));
        await settle(fixture);
      }
      [...dialog().querySelectorAll('button')]
        .find((b) => b.textContent?.trim() === 'Apply')!
        .click();
      await settle(fixture);
      const q = `status:'failed' queued:'${year}-12-01..${year}-12-15'`;
      expect(param(await answer(fixture, { items: [j1], ...page }), 'q')).toBe(
        q,
      );
      expect(urlQ()).toBe(q);
      expect(chips(fixture).textContent).toContain('Status: failed');
      expect(chips(fixture).textContent).toContain('Queued: 1 Dec to 15 Dec');

      await open(fixture);
      expect(control<HTMLSelectElement>('Status').value).toBe('failed');
      expect(control('Queued from').value).toBe(`${year}-12-01`);
      expect(control('Queued to').value).toBe(`${year}-12-15`);
      TestBed.inject(Dialog).closeAll();
      await settle(fixture);

      chips(fixture)
        .querySelector<HTMLElement>('[aria-label="Remove Status: failed"]')!
        .click();
      await settle(fixture);
      expect(param(await answer(fixture, { items: [j1], ...page }), 'q')).toBe(
        `queued:'${year}-12-01..${year}-12-15'`,
      );
      expect(chips(fixture).textContent).toContain('Queued: 1 Dec to 15 Dec');
      expect(chips(fixture).textContent).not.toContain('Status');
    });

    it('S12.5.7: one form', async () => {
      const fixture = await route();
      await answer(fixture, { items: [j1], ...page });
      expect(form(fixture)?.closest('app-search-box')).toBeTruthy();
      await open(fixture);
      expect(dialog().querySelector('app-filter-form')).not.toBeNull();
    });

    it('S12.5.7: live', async () => {
      const running = job('j1', 'artwork', '2026-01-01T00:00:01Z', {
        state: 'running',
        progress: 40,
      });
      const fixture = await route('/jobs?q=status:running');
      expect(
        param(await answer(fixture, { items: [running], ...page }), 'q'),
      ).toBe('status:running');

      const done = asFrame(running, { state: 'succeeded', progress: 100 });
      fake.lastFrames.set(new Map([[done.id, done]]));
      await settle(fixture);
      await tick();
      http
        .expectOne(isGet('j1'))
        .flush({ ...running, state: 'succeeded', log: [] });
      await settle(fixture);
      http.expectNone(isList);
      expect(types(fixture)).toEqual(['artwork']);

      const newer = job('j4', 'check', '2026-01-01T00:00:04Z', {
        state: 'running',
      });
      fake.lastFrames.set(
        new Map([
          [done.id, done],
          [newer.id, asFrame(newer)],
        ]),
      );
      await settle(fixture);
      const req = await answer(fixture, { items: [newer], ...page });
      expect(param(req, 'q')).toBe('status:running');
      expect(types(fixture)).toEqual(['check']);
    });

    it('S12.5.7: empty', async () => {
      const fixture = await route('/jobs?q=status:failed');
      await answer(fixture, { items: [], ...page });
      expect(text(fixture, 'jobs-empty')).toBe('No jobs match');
    });
  });
});
