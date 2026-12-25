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

  afterEach(() => http.verify());

  const create = () => {
    const fixture = TestBed.createComponent(BottomBar);
    fixture.detectChanges();
    return fixture;
  };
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
    expect(el.textContent).toContain('Connected');
    fake.connection.set('reconnecting');
    fixture.detectChanges();
    expect(el.textContent).toContain('Reconnecting…');
    fake.connection.set('open');
    fixture.detectChanges();
    expect(el.textContent).toContain('Connected');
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
});
