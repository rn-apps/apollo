import { provideHttpClient } from '@angular/common/http';
import {
  HttpTestingController,
  provideHttpClientTesting,
} from '@angular/common/http/testing';
import { ApplicationInitStatus, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { provideRnfToasts } from '@rn-forge/ng-tailwind';
import { provideApiClient } from '../core/api-client';
import type { JobFrame, StatusFrame } from '../core/live/frames';
import { LiveState } from '../core/live/live-state';
import { BottomBar } from './bottom-bar';
import { Shell } from './shell';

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
  extra: Partial<JobFrame> = {},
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
    ...extra,
  };
}

describe('bottom bar', () => {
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
        provideRouter([]),
        { provide: LiveState, useValue: fake },
        provideRnfToasts({ closeLabel: 'Dismiss' }),
      ],
    });
    await TestBed.inject(ApplicationInitStatus).donePromise;
    http = TestBed.inject(HttpTestingController);
  });

  afterEach(() => {
    setWidth(1024);
    http.verify();
  });

  const create = () => {
    const fixture = TestBed.createComponent(BottomBar);
    fixture.detectChanges();
    return fixture;
  };
  const end = (el: HTMLElement) =>
    el.querySelector<HTMLElement>('[data-testid="bar-status"]')!;
  const dot = (el: HTMLElement) =>
    el.querySelector<HTMLElement>('footer span.size-2.rounded-full');
  const buttons = (el: HTMLElement) =>
    [...el.querySelectorAll('button')].filter(
      (b) => b.textContent?.trim() === 'Resume',
    );

  it('S2.5.5: resume held worker', async () => {
    fake.status.set({ worker: { state: 'held', held: 2 } });
    const fixture = create();
    const el = fixture.nativeElement as HTMLElement;
    expect(el.textContent).toContain('2 held');
    expect(buttons(el).length).toBe(1);
    buttons(el)[0].click();
    await new Promise((resolve) => setTimeout(resolve));
    const req = http.expectOne((r) => r.url.endsWith('/v1/jobs/worker/resume'));
    expect(req.request.method).toBe('POST');
    req.flush({ state: 'running', held: 0 });
    await fixture.whenStable();

    fake.status.set({ worker: { state: 'running', held: 0 } });
    fixture.detectChanges();
    expect(buttons(el).length).toBe(0);
  });

  it('S2.5.5: connection state', () => {
    const fixture = create();
    const el = fixture.nativeElement as HTMLElement;
    expect(el.textContent).toContain('Ready');
    fake.connection.set('reconnecting');
    fixture.detectChanges();
    expect(el.textContent).toContain('Reconnecting…');
    fake.connection.set('open');
    fixture.detectChanges();
    expect(el.textContent).toContain('Ready');
  });

  it('S4.4.1: active job', () => {
    fake.jobs.set(
      new Map([
        ['a', frame('a', 'check', 'pending')],
        ['b', frame('b', 'scan', 'running')],
      ]),
    );
    const fixture = create();
    const el = fixture.nativeElement as HTMLElement;
    const items = el.querySelectorAll('app-job-progress');
    expect(items.length).toBe(1);
    expect(items[0].getAttribute('data-variant')).toBe('compact');
    expect(items[0].textContent).toContain('scan');
    fake.jobs.set(new Map());
    fixture.detectChanges();
    expect(el.querySelectorAll('app-job-progress').length).toBe(0);
  });

  it('S2.5.5: shell mounts the bar', () => {
    const fixture = TestBed.createComponent(Shell);
    fixture.detectChanges();
    expect(
      (fixture.nativeElement as HTMLElement).querySelector(
        '[data-testid="bottom-bar"]',
      ),
    ).not.toBeNull();
  });

  it('S5.6.2: one element', () => {
    const fixture = TestBed.createComponent(Shell);
    fixture.detectChanges();
    const audio = (fixture.nativeElement as HTMLElement).querySelectorAll(
      'audio',
    );
    expect(audio.length).toBe(1);
    expect(audio[0].closest('app-player-bar')).not.toBeNull();
  });

  it('S2.8.4: ready', () => {
    fake.status.set({ worker: { state: 'running', held: 0 } });
    const fixture = create();
    const el = fixture.nativeElement as HTMLElement;
    expect(end(el).textContent).toContain('Ready');
    expect(end(el).textContent).toContain('No active jobs');
    expect(dot(el)?.classList).toContain('bg-success');
    expect(dot(el)?.getAttribute('aria-hidden')).toBe('true');

    fake.jobs.set(new Map([['b', frame('b', 'scan', 'running')]]));
    fixture.detectChanges();
    expect(el.querySelector('app-job-progress')?.textContent).toContain('scan');
    expect(el.textContent).not.toContain('Ready');
    expect(el.textContent).not.toContain('No active jobs');
    expect(dot(el)?.classList).toContain('bg-info');
    expect(dot(el)?.getAttribute('aria-hidden')).toBe('true');
  });

  it('S2.8.4: states kept', () => {
    const fixture = create();
    const el = fixture.nativeElement as HTMLElement;
    const job = new Map([['b', frame('b', 'scan', 'running')]]);
    const show = (
      connection: 'open' | 'reconnecting' | 'closed',
      state: 'running' | 'held' | 'paused',
      jobs = new Map<string, JobFrame>(),
    ) => {
      fake.connection.set(connection);
      fake.status.set({
        worker: { state, held: state === 'held' ? 2 : 0 },
      });
      fake.jobs.set(jobs);
      fixture.detectChanges();
    };
    const expectState = (
      tone: string,
      lines: string,
      resume: number,
      progress = 0,
    ) => {
      expect(dot(el)?.classList).toContain(tone);
      expect(
        [...end(el).querySelectorAll('[data-testid="status-text"] > *')]
          .map((line) => line.textContent?.trim())
          .join('|'),
      ).toBe(lines);
      expect(buttons(el).length).toBe(resume);
      expect(el.querySelectorAll('app-job-progress').length).toBe(progress);
    };

    show('reconnecting', 'running');
    expectState('bg-warning', 'Reconnecting…|', 0);
    show('reconnecting', 'held', job);
    expectState('bg-warning', 'Reconnecting…|2 held', 1, 1);
    show('reconnecting', 'paused');
    expectState('bg-warning', 'Reconnecting…|Paused', 1);
    show('closed', 'running');
    expectState('bg-danger', 'Offline|', 0);
    show('closed', 'held');
    expectState('bg-danger', 'Offline|2 held', 1);
    show('open', 'held');
    expectState('bg-warning', '2 held|No active jobs', 1);
    show('open', 'held', job);
    expectState('bg-warning', '2 held|', 1, 1);
    show('open', 'paused');
    expectState('bg-warning', 'Paused|No active jobs', 1);
    show('open', 'paused', job);
    expectState('bg-warning', 'Paused|', 1, 1);
  });

  it('S2.8.4: narrow (status)', () => {
    setWidth(390);
    const fixture = create();
    const el = fixture.nativeElement as HTMLElement;
    const expectDot = (name: string) => {
      expect(end(el).textContent?.trim()).toBe('');
      expect(end(el).children.length).toBe(1);
      expect(end(el).firstElementChild).toBe(dot(el));
      expect(dot(el)?.getAttribute('role')).toBe('img');
      expect(dot(el)?.getAttribute('aria-label')).toBe(name);
      expect(dot(el)?.getAttribute('aria-hidden')).toBeNull();
    };

    expectDot('Ready');
    fake.status.set({ worker: { state: 'held', held: 2 } });
    fixture.detectChanges();
    expectDot('2 held');
    fake.status.set({ worker: { state: 'running', held: 0 } });
    fake.jobs.set(new Map([['b', frame('b', 'scan', 'running')]]));
    fixture.detectChanges();
    expectDot('Job running');
  });

  it('S2.8.4: one height', () => {
    const height = () => {
      const fixture = create();
      const el = fixture.nativeElement as HTMLElement;
      const footer = el.querySelector('footer')!;
      expect(footer.classList).not.toContain('flex-wrap');
      expect(el.querySelector('app-player-bar')!.classList).not.toContain(
        'flex-wrap',
      );
      return [...footer.classList].filter((c) => c.startsWith('h-['));
    };
    expect(height()).toEqual(['h-[54px]']);
    setWidth(390);
    expect(height()).toEqual(['h-[46px]']);
  });

  it('S2.8.5: beets credit', () => {
    const credit = () =>
      (create().nativeElement as HTMLElement).querySelector(
        'footer a[href="https://beets.io"]',
      );
    expect(credit()?.textContent?.replace(/\s+/g, ' ').trim()).toBe(
      'tag index powered by beets',
    );
    setWidth(390);
    expect(credit()).toBeNull();
  });
});
