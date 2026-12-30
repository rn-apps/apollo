import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { provideHttpClient } from '@angular/common/http';
import {
  HttpTestingController,
  provideHttpClientTesting,
} from '@angular/common/http/testing';
import { ApplicationInitStatus, signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideApiClient } from '../../core/api-client';
import type { JobFrame, StatusFrame } from '../../core/live/frames';
import { LiveState } from '../../core/live/live-state';
import { ScanAction } from './scan-action';

const defaultStatus = (): StatusFrame => ({
  worker: { state: 'running', held: 0 },
  capabilities: { library_mutation: { available: true, reason: null } },
});

const fake = {
  status: signal<StatusFrame | null>(defaultStatus()),
  jobs: signal<ReadonlyMap<string, JobFrame>>(new Map()),
};

const liveJob = (type: JobFrame['type']): ReadonlyMap<string, JobFrame> =>
  new Map([
    [
      'a',
      {
        id: 'a',
        type,
        state: 'running',
        progress: 0,
        progressNote: null,
        error: null,
        createdAt: '2026-01-01T00:00:01Z',
        startedAt: null,
        finishedAt: null,
      },
    ],
  ]);

function files(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = join(dir, e.name);
    return e.isDirectory() ? files(p) : [p];
  });
}

describe('scan action', () => {
  let http: HttpTestingController;
  let fixture: ComponentFixture<ScanAction>;
  let submitted: string[];

  beforeEach(async () => {
    fake.status.set(defaultStatus());
    fake.jobs.set(new Map());
    TestBed.configureTestingModule({
      providers: [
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

  const settle = async () => {
    for (let i = 0; i < 4; i++) {
      fixture.detectChanges();
      await fixture.whenStable();
    }
  };
  const mount = async () => {
    fixture = TestBed.createComponent(ScanAction);
    submitted = [];
    fixture.componentInstance.submitted.subscribe((id) => submitted.push(id));
    await settle();
  };
  const q = (selector: string) =>
    (fixture.nativeElement as HTMLElement).querySelector(selector);
  const button = () => q('[data-testid=scan]') as HTMLButtonElement;
  const reason = () => q('[data-testid=scan-reason]')?.textContent?.trim();
  const post = async () => {
    await new Promise((r) => setTimeout(r));
    return http.expectOne(
      (r) => r.method === 'POST' && r.url.endsWith('/v1/jobs'),
    );
  };

  it('S2.8.2: one scan action', async () => {
    await mount();
    expect(button().textContent?.trim()).toBe('Scan library');
    expect(button().disabled).toBe(false);
    expect(reason()).toBeUndefined();

    button().click();
    await settle();
    const req = await post();
    expect(req.request.body).toEqual({ type: 'scan' });
    expect(button().disabled).toBe(true);
    req.flush({ jobId: 'j9' }, { status: 202, statusText: 'Accepted' });
    await settle();
    expect(submitted).toEqual(['j9']);
    expect(button().disabled).toBe(false);

    fake.jobs.set(liveJob('scan'));
    await settle();
    expect(button().disabled).toBe(true);
    expect(reason()).toBe('A scan is already running');
    const described = button().getAttribute('aria-describedby') as string;
    expect(q(`#${described}`)?.textContent?.trim()).toBe(
      'A scan is already running',
    );

    fake.jobs.set(liveJob('check'));
    await settle();
    expect(button().disabled).toBe(false);
    expect(reason()).toBeUndefined();

    fixture.componentRef.setInput('busy', true);
    await settle();
    expect(button().disabled).toBe(true);
    expect(reason()).toBe('A scan is already running');
    fixture.componentRef.setInput('busy', false);

    const why = 'The library is on iCloud';
    fake.jobs.set(liveJob('scan'));
    fake.status.set({
      ...defaultStatus(),
      capabilities: { library_mutation: { available: false, reason: why } },
    });
    await settle();
    expect(button().disabled).toBe(true);
    expect(reason()).toBe(why);
    expect(button().getAttribute('title')).toBe(why);

    fake.jobs.set(new Map());
    fake.status.set(null);
    await settle();
    expect(button().disabled).toBe(true);
    expect(reason()).toBeUndefined();
    expect(button().getAttribute('aria-describedby')).toBeNull();
  });

  it('S2.8.2: one scan action (refused)', async () => {
    await mount();
    button().click();
    await settle();
    (await post()).flush(
      {
        type: '/problems/conflict',
        title: 'Conflict',
        status: 409,
        detail: 'Busy',
      },
      {
        status: 409,
        statusText: 'Conflict',
        headers: { 'Content-Type': 'application/problem+json' },
      },
    );
    await settle();
    expect(q('[role=alert]')?.textContent?.trim()).toBe('Busy');
    expect(q('[data-testid=scan-error]')).not.toBeNull();
    expect(submitted).toEqual([]);
    expect(button().disabled).toBe(false);

    button().click();
    await settle();
    expect(q('[role=alert]')).toBeNull();
    (await post()).flush(
      { jobId: 'j9' },
      { status: 202, statusText: 'Accepted' },
    );
    await settle();
  });

  it('S2.8.2: one scan action (source)', () => {
    const root = join(process.cwd(), 'apps/web/src/app');
    const found = files(root)
      .map((f) =>
        f
          .slice(root.length + 1)
          .split('\\')
          .join('/'),
      )
      .filter(
        (f) =>
          f.endsWith('.ts') && !f.endsWith('.spec.ts') && !f.startsWith('api/'),
      )
      .filter((f) =>
        readFileSync(join(root, f), 'utf8').includes('Scan library'),
      );
    expect(found).toEqual(['domain/scan/scan-action.ts']);
  });
});
