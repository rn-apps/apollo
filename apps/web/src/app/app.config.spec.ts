import {
  HttpTestingController,
  provideHttpClientTesting,
} from '@angular/common/http/testing';
import { ApplicationInitStatus, ApplicationRef, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { LocalStorageService } from '@rn-forge/ng/core';
import { RnfToasts } from '@rn-forge/ng-tailwind';
import { appConfig } from './app.config';
import { LiveState } from './core/live/live-state';
import { DryRunFlow } from './domain/dry-run/dry-run-flow';

describe('appConfig', () => {
  beforeEach(() => {
    localStorage.clear();
    TestBed.configureTestingModule({ providers: appConfig.providers });
  });

  it('configures ngkit so LocalStorageService round-trips JSON', () => {
    const storage = TestBed.inject(LocalStorageService);
    storage.setJSON('prefs', { theme: 'dark' });
    expect(storage.getJSON<{ theme: string }>('prefs')).toEqual({
      theme: 'dark',
    });
  });

  it('S14.2.2: provided', async () => {
    TestBed.configureTestingModule({
      providers: [
        provideHttpClientTesting(),
        { provide: LiveState, useValue: { lastFrames: signal(new Map()) } },
      ],
    });
    await TestBed.inject(ApplicationInitStatus).donePromise;
    const http = TestBed.inject(HttpTestingController);
    const stable = () => TestBed.inject(ApplicationRef).whenStable();
    const tick = () => new Promise((r) => setTimeout(r));
    const plan = {
      token: 't1',
      refusals: [],
      items: [
        {
          target: { kind: 'track' as const, id: 1 },
          before: { title: 'A' },
          after: { title: 'B' },
        },
      ],
    };

    const result = TestBed.inject(DryRunFlow).run({
      title: 'Save tags',
      preview: () => Promise.resolve(plan),
      apply: () => Promise.resolve({ batchId: 'b1' }),
    });
    await stable();
    await stable();
    Array.from(document.body.querySelectorAll('button'))
      .find((b) => b.textContent?.trim() === 'Apply')
      ?.click();
    await result;
    await stable();

    const toast = TestBed.inject(RnfToasts).toasts()[0].options;
    expect(toast.message).toBe('Changes applied');
    expect(toast.action?.label).toBe('Undo');
    toast.action?.run();
    await tick();

    const req = http.expectOne((r) =>
      r.url.endsWith('/v1/audit/batches/b1/undo'),
    );
    expect(req.request.method).toBe('POST');
    expect(req.request.body).toEqual({ dryRun: true });
    req.flush({
      affected: 1,
      truncated: false,
      planToken: 'u1',
      refusals: [],
      items: [
        {
          id: 1,
          path: '/m/1.mp3',
          before: { title: 'B' },
          after: { title: 'A' },
          relocation: null,
        },
      ],
    });
    await tick();
    await stable();

    expect(
      document.body.querySelector('app-dry-run-dialog h2')?.textContent?.trim(),
    ).toBe('Undo');
    http.verify();
  });
});
