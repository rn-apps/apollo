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
  const buttons = (el: HTMLElement) =>
    [...el.querySelectorAll('button')].filter(
      (b) => b.textContent?.trim() === 'Resume',
    );

  it('S2.5.5: resume held worker', async () => {
    setWidth(1280);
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

  it('S4.4.1: active job', () => {
    setWidth(1280);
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

  const bar = (width: number) => {
    setWidth(width);
    const fixture = create();
    const host = fixture.nativeElement as HTMLElement;
    return {
      fixture,
      host,
      footer: host.querySelector('footer')!,
      cell: host.querySelector('app-status-cell')!,
    };
  };

  it('S2.8.8: flush', () => {
    for (const width of [1280, 1000]) {
      const { host, footer } = bar(width);
      expect(host.classList).not.toContain('p-2');
      expect(footer.classList).toContain('border-t');
      expect(footer.classList).not.toContain('border');
      expect(footer.classList).not.toContain('rounded-lg');
    }
  });

  it('S2.8.8: card on a phone', () => {
    const { fixture, host, footer } = bar(390);
    expect(host.classList).toContain('p-2');
    expect(footer.classList).toContain('rounded-lg');
    expect(footer.classList).toContain('border');
    setWidth(1280);
    fixture.detectChanges();
    expect(host.classList).not.toContain('p-2');
    expect(footer.classList).not.toContain('rounded-lg');
    expect(footer.classList).not.toContain('border');
  });

  it('S2.8.8: dividers', () => {
    for (const width of [1280, 1000]) {
      const { host, cell } = bar(width);
      expect(cell.classList).toContain('border-l');
      expect(cell.classList).toContain('border-border');
      if (width === 1280) {
        const credit = host.querySelector('app-beets-credit')!;
        for (const c of ['border-l', 'border-border', 'hidden', 'xl:flex']) {
          expect(credit.classList).toContain(c);
        }
      }
    }
    const { host, cell } = bar(390);
    expect(cell.classList).not.toContain('border-l');
    expect(host.querySelector('app-beets-credit')).toBeNull();
  });

  it('S2.8.8: centred status', () => {
    const { host, footer, cell } = bar(1280);
    for (const c of ['min-w-56', 'justify-center', 'px-3']) {
      expect(cell.classList).toContain(c);
    }
    for (const c of ['gap-3', 'px-3', 'pr-3']) {
      expect(footer.classList).not.toContain(c);
    }
    expect(host.querySelector('app-player-bar')!.classList).toContain('pr-3');
    expect(bar(1000).cell.classList).not.toContain('min-w-56');
  });
});
