import { provideHttpClient } from '@angular/common/http';
import {
  HttpTestingController,
  provideHttpClientTesting,
} from '@angular/common/http/testing';
import { ApplicationInitStatus, Component, signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import { provideApiClient } from '../core/api-client';
import type { JobFrame, StatusFrame } from '../core/live/frames';
import { LiveState } from '../core/live/live-state';
import { StatusCell } from './status-cell';

@Component({ template: '' })
class Dummy {}

const fake = {
  status: signal<StatusFrame | null>(null),
  jobs: signal<ReadonlyMap<string, JobFrame>>(new Map()),
  connection: signal<'open' | 'reconnecting' | 'closed'>('open'),
  lastFrames: signal<ReadonlyMap<string, JobFrame>>(new Map()),
};

const setWidth = (width: number) => {
  Object.defineProperty(window, 'innerWidth', {
    configurable: true,
    value: width,
  });
  window.dispatchEvent(new Event('resize'));
};

function frame(
  id: string,
  type: JobFrame['type'],
  state: JobFrame['state'],
): JobFrame {
  return {
    id,
    type,
    state,
    progress: 40,
    progressNote: null,
    error: null,
    createdAt: '2026-01-01T00:00:00Z',
    startedAt: null,
    finishedAt: null,
  };
}

const jobs = (...items: JobFrame[]) =>
  new Map(items.map((job) => [job.id, job]));

const worker = (state: 'running' | 'held' | 'paused'): StatusFrame => ({
  worker: { state, held: state === 'held' ? 2 : 0 },
});

describe('status cell', () => {
  let http: HttpTestingController;

  beforeEach(async () => {
    fake.status.set(null);
    fake.jobs.set(new Map());
    fake.connection.set('open');
    fake.lastFrames.set(new Map());
    TestBed.configureTestingModule({
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        ...provideApiClient(),
        provideRouter([{ path: '**', component: Dummy }]),
        { provide: LiveState, useValue: fake },
      ],
    });
    await TestBed.inject(ApplicationInitStatus).donePromise;
    http = TestBed.inject(HttpTestingController);
  });

  afterEach(() => {
    setWidth(1024);
    http.verify();
  });

  const create = (width = 1280) => {
    setWidth(width);
    const fixture = TestBed.createComponent(StatusCell);
    fixture.detectChanges();
    return fixture;
  };
  const host = (fixture: ComponentFixture<StatusCell>) =>
    fixture.nativeElement as HTMLElement;
  const trigger = (el: HTMLElement) => el.querySelector('button')!;
  const bg = (el: HTMLElement) =>
    [...el.querySelector('span.rounded-full')!.classList].find((c) =>
      c.startsWith('bg-'),
    );
  const lines = (el: HTMLElement) =>
    [...el.querySelectorAll('[data-testid="status-text"] > *')].map((line) =>
      line.textContent?.trim(),
    );
  const resumes = (el: ParentNode) =>
    [...el.querySelectorAll('button')].filter(
      (b) => b.textContent?.trim() === 'Resume',
    );
  const dialog = () => document.querySelector<HTMLElement>('[role="dialog"]');
  const row = (testid: string) =>
    dialog()!.querySelector<HTMLElement>(`[data-testid="${testid}"]`);
  const href = (testid: string) => {
    const el = row(testid)!;
    return (el.matches('a') ? el : el.querySelector('a'))?.getAttribute('href');
  };
  const text = (el: Element | null) =>
    el?.textContent?.replace(/\s+/g, ' ').trim();
  const open = async (fixture: ComponentFixture<StatusCell>) => {
    trigger(host(fixture)).click();
    fixture.detectChanges();
    await fixture.whenStable();
  };
  const flushResume = async () => {
    await new Promise((resolve) => setTimeout(resolve));
    const req = http.expectOne((r) => r.url.endsWith('/v1/jobs/worker/resume'));
    expect(req.request.method).toBe('POST');
    req.flush({ state: 'running', held: 0 });
  };

  it('S2.8.6: one status', () => {
    const fixture = create();
    const el = host(fixture);
    const running = jobs(frame('b', 'scan', 'running'));
    const shows = (
      connection: 'open' | 'reconnecting' | 'closed',
      status: StatusFrame | null,
      active = new Map<string, JobFrame>(),
    ) => {
      fake.connection.set(connection);
      fake.status.set(status);
      fake.jobs.set(active);
      fixture.detectChanges();
      return [lines(el)[0], bg(el)];
    };
    const ok = worker('running');
    const held = worker('held');
    expect(shows('closed', ok)).toEqual(['Offline', 'bg-danger']);
    expect(shows('reconnecting', ok)).toEqual(['Reconnecting…', 'bg-warning']);
    expect(shows('open', null)).toEqual(['Checking…', 'bg-neutral']);
    expect(shows('open', { ...ok, health: 'error' })).toEqual([
      'Error',
      'bg-danger',
    ]);
    expect(shows('open', { ...ok, health: 'degraded' })).toEqual([
      'Degraded',
      'bg-warning',
    ]);
    expect(shows('open', held)).toEqual(['Healthy', 'bg-warning']);
    expect(shows('open', worker('paused'))).toEqual(['Healthy', 'bg-warning']);
    expect(shows('open', ok, running)).toEqual(['Healthy', 'bg-info']);
    expect(shows('open', ok, jobs(frame('a', 'check', 'pending')))).toEqual([
      'Healthy',
      'bg-info',
    ]);
    expect(shows('open', ok)).toEqual(['Healthy', 'bg-success']);
    expect(shows('open', { ...ok, health: 'ok' })).toEqual([
      'Healthy',
      'bg-success',
    ]);
    // Precedence.
    expect(shows('closed', { ...ok, health: 'error' })).toEqual([
      'Offline',
      'bg-danger',
    ]);
    expect(shows('open', { ...held, health: 'error' })).toEqual([
      'Error',
      'bg-danger',
    ]);
    expect(shows('open', held, running)).toEqual(['Healthy', 'bg-warning']);
  });

  it('S2.8.6: second line', () => {
    const fixture = create();
    const el = host(fixture);
    const second = (
      status: StatusFrame,
      active = new Map<string, JobFrame>(),
    ) => {
      fake.status.set(status);
      fake.jobs.set(active);
      fixture.detectChanges();
      return lines(el)[1];
    };
    const running = jobs(frame('b', 'scan', 'running'));
    expect(second(worker('held'))).toBe('2 held');
    expect(second(worker('paused'))).toBe('Paused');
    expect(second(worker('running'), running)).toBe('Job running');
    expect(
      second(worker('running'), jobs(frame('a', 'check', 'pending'))),
    ).toBe('Job pending');
    expect(second(worker('running'))).toBe('No active jobs');
    expect(second(worker('held'), running)).toBe('2 held');
    fake.connection.set('reconnecting');
    expect(second(worker('held'))).toBe('2 held');
    expect(second(worker('running'))).toBe('No active jobs');
  });

  it('S2.8.6: full cell', async () => {
    fake.status.set(worker('held'));
    fake.jobs.set(jobs(frame('b', 'scan', 'running')));
    const fixture = create();
    const el = host(fixture);
    expect(lines(el)).toEqual(['Healthy', '2 held']);
    const progress = el.querySelectorAll('app-job-progress');
    expect(progress.length).toBe(1);
    expect(progress[0].getAttribute('data-variant')).toBe('compact');
    expect(trigger(el).contains(progress[0])).toBe(false);
    expect(resumes(el).length).toBe(1);
    resumes(el)[0].click();
    await flushResume();
    await fixture.whenStable();
    fake.status.set(worker('running'));
    fixture.detectChanges();
    expect(resumes(el).length).toBe(0);
  });

  it('S2.8.6: dot', () => {
    for (const width of [1000, 390]) {
      fake.status.set(worker('held'));
      fake.jobs.set(jobs(frame('b', 'scan', 'running')));
      const fixture = create(width);
      const el = host(fixture);
      const button = trigger(el);
      expect(button.classList).toContain('size-11');
      expect(button.textContent?.trim()).toBe('');
      expect(button.children.length).toBe(1);
      expect(button.children[0].getAttribute('aria-hidden')).toBe('true');
      expect(el.querySelector('app-job-progress')).toBeNull();
      expect(resumes(el).length).toBe(0);
    }
  });

  it('S2.8.6: card', async () => {
    fake.status.set(worker('running'));
    const fixture = create();
    const button = trigger(host(fixture));
    expect(button.getAttribute('aria-label')).toBe(
      'Status: Healthy, No active jobs',
    );
    expect(button.getAttribute('type')).toBe('button');
    expect(button.querySelector('button')).toBeNull();
    expect(dialog()).toBeNull();
    await open(fixture);
    expect(dialog()?.getAttribute('aria-label')).toBe('Status');
  });

  it('S2.8.6: card contents', async () => {
    const full: StatusFrame = {
      ...worker('running'),
      tracks: 12338,
      errors: 2,
      version: '1.2.3',
    };
    fake.status.set(full);
    const fixture = create();
    await open(fixture);
    expect(
      [...dialog()!.querySelectorAll('[data-testid^="card-"]')].map((e) =>
        e.getAttribute('data-testid'),
      ),
    ).toEqual([
      'card-health',
      'card-jobs',
      'card-tracks',
      'card-errors',
      'card-version',
    ]);
    expect(text(row('card-health'))).toBe('Healthy');
    expect(href('card-health')).toBe('/settings');
    expect(text(row('card-jobs'))).toBe('No active jobs');
    expect(href('card-jobs')).toBe('/jobs');
    expect(text(row('card-tracks'))).toBe('12,338 tracks');
    expect(href('card-tracks')).toBe('/library');
    expect(text(row('card-errors'))).toBe('2 errors');
    expect(href('card-errors')).toBe('/settings');
    expect(text(row('card-version'))).toBe('apollo 1.2.3');
    expect(dialog()!.querySelector('app-beets-credit a')).not.toBeNull();

    fake.status.set({ ...full, tracks: 1, errors: 1 });
    fixture.detectChanges();
    expect(text(row('card-tracks'))).toBe('1 track');
    expect(text(row('card-errors'))).toBe('1 error');

    fake.status.set({ ...full, errors: 0 });
    fixture.detectChanges();
    expect(row('card-errors')).toBeNull();

    fake.status.set(null);
    fixture.detectChanges();
    expect(row('card-health')).not.toBeNull();
    expect(row('card-jobs')).not.toBeNull();
    expect(row('card-tracks')).toBeNull();
    expect(row('card-errors')).toBeNull();
    expect(row('card-version')).toBeNull();
    expect(dialog()!.querySelector('app-beets-credit a')).not.toBeNull();
  });

  it('S2.8.6: card follows live state', async () => {
    fake.status.set(worker('running'));
    const fixture = create();
    const el = host(fixture);
    await open(fixture);

    fake.jobs.set(jobs(frame('b', 'scan', 'running')));
    fake.status.set({ ...worker('running'), health: 'degraded' });
    fixture.detectChanges();
    expect(text(row('card-jobs'))).toContain('scan');
    expect(text(row('card-health'))).toBe('Degraded');

    setWidth(1000);
    fixture.detectChanges();
    await fixture.whenStable();
    expect(dialog()).not.toBeNull();

    dialog()!.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }),
    );
    fixture.detectChanges();
    expect(dialog()).toBeNull();
    expect(document.activeElement).toBe(trigger(el));

    await open(fixture);
    (row('card-health') as HTMLAnchorElement).click();
    fixture.detectChanges();
    await fixture.whenStable();
    expect(dialog()).toBeNull();
    expect(TestBed.inject(Router).url).toBe('/settings');
  });

  it('S2.8.6: resume from the card', async () => {
    fake.status.set(worker('held'));
    const fixture = create(390);
    await open(fixture);
    expect(resumes(row('card-jobs')!).length).toBe(1);
    expect(row('card-jobs')!.querySelector('a button')).toBeNull();
    resumes(dialog()!)[0].click();
    await flushResume();
    await fixture.whenStable();
    expect(dialog()).not.toBeNull();
  });
});
