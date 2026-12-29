import { provideHttpClient } from '@angular/common/http';
import {
  HttpTestingController,
  provideHttpClientTesting,
} from '@angular/common/http/testing';
import { ApplicationInitStatus, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { provideApiClient } from '../../core/api-client';
import type { JobFrame } from '../../core/live/frames';
import { LiveState } from '../../core/live/live-state';
import { JobProgress } from './job-progress';

const fake = {
  jobs: signal<ReadonlyMap<string, JobFrame>>(new Map()),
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

function collect(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return collect(path);
    return /\.(ts|html)$/.test(entry.name) && !entry.name.endsWith('.spec.ts')
      ? [path]
      : [];
  });
}

describe('job progress', () => {
  let http: HttpTestingController;

  beforeEach(async () => {
    fake.jobs.set(new Map());
    fake.lastFrames.set(new Map());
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

  const create = (
    job: JobFrame,
    variant: 'full' | 'row' | 'compact' | 'bar',
  ) => {
    const fixture = TestBed.createComponent(JobProgress);
    fixture.componentRef.setInput('job', job);
    fixture.componentRef.setInput('variant', variant);
    fixture.detectChanges();
    return fixture;
  };
  const cancelButtons = (el: HTMLElement) =>
    [...el.querySelectorAll('button')].filter(
      (b) => b.textContent?.trim() === 'Cancel',
    );

  it('S4.4.1: live update', () => {
    const job = frame('j1', 'scan', 'running');
    const fixture = create(job, 'row');
    const el = fixture.nativeElement as HTMLElement;
    const bar = el.querySelector('rnf-progress-bar progress');
    expect(bar?.getAttribute('value')).toBe('40');
    expect(bar?.getAttribute('aria-label')).toBe('scan progress');
    fake.lastFrames.set(
      new Map([['j1', { ...job, progress: 70, progressNote: '7 of 10' }]]),
    );
    fixture.detectChanges();
    expect(
      el.querySelector('rnf-progress-bar progress')?.getAttribute('value'),
    ).toBe('70');
    expect(el.textContent).toContain('7 of 10');
  });

  it('S4.4.1: terminal', async () => {
    const job = frame('j1', 'scan', 'running');
    const fixture = create(job, 'row');
    const el = fixture.nativeElement as HTMLElement;
    expect(cancelButtons(el).length).toBe(1);
    cancelButtons(el)[0].click();
    await new Promise((resolve) => setTimeout(resolve));
    const req = http.expectOne((r) => r.url.endsWith('/v1/jobs/j1/cancel'));
    expect(req.request.method).toBe('POST');
    req.flush(null, { status: 202, statusText: 'Accepted' });
    await fixture.whenStable();

    fake.lastFrames.set(
      new Map([['j1', { ...job, state: 'failed', error: 'disk full' }]]),
    );
    fixture.detectChanges();
    expect(el.querySelector('rnf-status-badge')?.textContent).toContain(
      'failed',
    );
    expect(el.textContent).toContain('disk full');
    expect(cancelButtons(el).length).toBe(0);

    const compact = create(frame('j2', 'scan', 'running'), 'compact');
    const cel = compact.nativeElement as HTMLElement;
    expect(cel.querySelector('rnf-status-badge')).toBeNull();
    expect(cancelButtons(cel).length).toBe(0);
  });

  it('S2.9.4: headless', () => {
    const fixture = create(
      frame('j1', 'scan', 'failed', { error: 'disk full' }),
      'full',
    );
    const el = fixture.nativeElement as HTMLElement;
    const spans = () =>
      [...el.querySelectorAll('[data-testid=job-progress] > span')].map((s) =>
        s.textContent?.trim(),
      );
    expect(spans()).toEqual(['scan', 'disk full']);
    fixture.componentRef.setInput('headless', true);
    fixture.detectChanges();
    expect(spans()).toEqual([]);
    expect(el.textContent).not.toContain('disk full');
    expect(el.querySelector('rnf-status-badge')?.textContent).toContain(
      'failed',
    );
  });

  it('S12.5.3: link', () => {
    const fixture = create(frame('j1', 'scan', 'running'), 'row');
    const el = fixture.nativeElement as HTMLElement;
    expect(el.querySelector('a')).toBeNull();
    fixture.componentRef.setInput('link', '/jobs/x');
    fixture.detectChanges();
    const link = el.querySelector('a');
    expect(link?.textContent?.trim()).toBe('scan');
    expect(link?.getAttribute('href')).toBe('/jobs/x');
    expect(link?.getAttribute('data-testid')).toBe('job-link');
  });

  it('S4.4.1: one rendering', () => {
    const base = join(process.cwd(), 'apps/web/src/app');
    const read = (rel: string) => {
      const path = join(base, rel);
      if (!existsSync(path)) throw new Error(`Missing file: ${path}`);
      return readFileSync(path, 'utf8');
    };
    const withBar = collect(base)
      .filter((f) => readFileSync(f, 'utf8').includes('<rnf-progress-bar'))
      .map((f) => relative(base, f));
    expect(withBar).toEqual(['domain/job-progress/job-progress.ts']);
    expect(read('shell/status-cell.ts')).toContain('variant="compact"');
    expect(read('shell/bottom-bar.ts')).not.toContain('<ng-content');
    expect(existsSync(join(base, 'domain/job-progress/active-job.ts'))).toBe(
      false,
    );
    expect(read('app.html').replace(/\s+/g, '')).toBe(
      '<app-shell><router-outlet/></app-shell>',
    );
  });

  it('S2.9.2: ellipsis (job row)', () => {
    const note = '12,000 of 12,338';
    const fixture = create(
      frame('j1', 'scan', 'running', { progressNote: note }),
      'row',
    );
    const cut = (fixture.nativeElement as HTMLElement).querySelector(
      `[title="${note}"]`,
    );
    expect(cut?.classList).toContain('truncate');
    expect(cut?.textContent?.trim()).toBe(note);
  });

  it('S12.5.5: bar has a width', () => {
    const fixture = create(frame('j1', 'scan', 'running'), 'bar');
    const bar = (fixture.nativeElement as HTMLElement).querySelector(
      'rnf-progress-bar',
    );
    // In a flex row the bar has no width of its own.
    expect(bar?.classList).toContain('w-16');
    expect(bar?.classList).toContain('flex-none');
  });
});
