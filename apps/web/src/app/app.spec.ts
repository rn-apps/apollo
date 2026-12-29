import { provideHttpClient } from '@angular/common/http';
import {
  HttpTestingController,
  provideHttpClientTesting,
} from '@angular/common/http/testing';
import { ApplicationInitStatus, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { provideRnfToasts } from '@rn-forge/ng-tailwind';
import { App } from './app';
import { provideApiClient } from './core/api-client';
import type { JobFrame, StatusFrame } from './core/live/frames';
import { LiveState } from './core/live/live-state';

const fake = {
  status: signal<StatusFrame | null>(null),
  jobs: signal<ReadonlyMap<string, JobFrame>>(new Map()),
  connection: signal<'open' | 'reconnecting' | 'closed'>('open'),
  lastFrames: signal<ReadonlyMap<string, JobFrame>>(new Map()),
};

const job: JobFrame = {
  id: 'j1',
  type: 'bulk_edit',
  state: 'running',
  progress: 40,
  progressNote: '12 of 30',
  error: null,
  createdAt: '2026-01-01T00:00:00Z',
  startedAt: '2026-01-01T00:00:01Z',
  finishedAt: null,
};

describe('app', () => {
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

  it('S2.5.5: bottom bar job', () => {
    const setWidth = (width: number) => {
      Object.defineProperty(window, 'innerWidth', {
        configurable: true,
        value: width,
      });
      window.dispatchEvent(new Event('resize'));
    };
    setWidth(1280);
    fake.jobs.set(new Map([['j1', job]]));
    const fixture = TestBed.createComponent(App);
    fixture.detectChanges();
    const bar = (fixture.nativeElement as HTMLElement).querySelector(
      '[data-testid="bottom-bar"]',
    );
    expect(bar?.textContent).toContain('bulk_edit');
    expect(bar?.textContent).toContain('12 of 30');
    const progress = bar?.querySelector('rnf-progress-bar progress');
    expect(progress?.getAttribute('value')).toBe('40');
    expect(progress?.getAttribute('aria-label')).toBe('bulk_edit progress');
    expect(
      bar?.querySelector('app-job-progress[data-variant=compact]'),
    ).not.toBeNull();
    setWidth(1024);
  });
});
