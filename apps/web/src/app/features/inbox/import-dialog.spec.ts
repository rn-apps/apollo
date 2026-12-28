import { provideHttpClient } from '@angular/common/http';
import {
  HttpTestingController,
  provideHttpClientTesting,
  TestRequest,
} from '@angular/common/http/testing';
import { ApplicationInitStatus, ApplicationRef } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import {
  LocalStorageService,
  provideRnForgeCoreConfig,
} from '@rn-forge/ng/core';
import { RnfModals } from '@rn-forge/ng-tailwind';
import { provideApiClient } from '../../core/api-client';
import { ImportDialog } from './import-dialog';

const isIntake = (r: { url: string }) => r.url.endsWith('/v1/intake/onboard');

const plan = (paths: string[], planToken = 't1') => ({
  files: paths.map((path) => ({ path, size: 1 })),
  fileCount: paths.length,
  totalSize: 12_340_000,
  truncated: false,
  planToken,
});

describe('import dialog', () => {
  let http: HttpTestingController;
  let closed: (string | null | undefined)[];

  beforeEach(async () => {
    localStorage.clear();
    TestBed.configureTestingModule({
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        ...provideApiClient(),
        provideRnForgeCoreConfig({ appName: 'apollo' }),
      ],
    });
    await TestBed.inject(ApplicationInitStatus).donePromise;
    http = TestBed.inject(HttpTestingController);
  });

  const settle = async (ms = 0) => {
    await new Promise((r) => setTimeout(r, ms));
    await TestBed.inject(ApplicationRef).whenStable();
    await new Promise((r) => setTimeout(r));
    await TestBed.inject(ApplicationRef).whenStable();
  };

  /** Past the 400 ms wait after the last change. */
  const debounce = () => settle(450);

  const open = async () => {
    closed = [];
    TestBed.inject(RnfModals)
      .open<ImportDialog, unknown, string | null>(ImportDialog, {
        size: 'dialog',
      })
      .closed.subscribe((result) => closed.push(result));
    await settle();
  };

  const dialog = () => document.body.querySelector('app-import-dialog')!;
  const text = () => dialog().textContent ?? '';
  const textarea = () => dialog().querySelector('textarea')!;
  const buttons = () => Array.from(dialog().querySelectorAll('button'));
  const primary = () =>
    buttons().find((b) => b.textContent?.trim().startsWith('Import'))!;
  const recent = () =>
    Array.from(dialog().querySelectorAll('[data-testid=recent] button')).map(
      (b) => b.textContent?.trim(),
    );

  const type = async (value: string) => {
    textarea().value = value;
    textarea().dispatchEvent(new Event('input'));
    await settle();
  };

  const answer = async (req: TestRequest, body: object, status = 200) => {
    req.flush(body, { status, statusText: 'x' });
    await settle();
  };

  const refuse = async (req: TestRequest, code: string, detail: string) => {
    req.flush(
      { type: `/problems/${code}`, title: 'Refused', status: 409, detail },
      {
        status: 409,
        statusText: 'Conflict',
        headers: { 'Content-Type': 'application/problem+json' },
      },
    );
    await settle();
  };

  it('S8.5.2: one step', async () => {
    await open();
    expect(primary().disabled).toBe(true);
    await type(' /m/a \n\n/m/b\n/m/a\n');
    http.expectNone(isIntake);
    await debounce();
    const preview = http.expectOne(isIntake);
    expect(preview.request.body).toEqual({
      paths: ['/m/a', '/m/b'],
      dryRun: true,
    });
    expect(text()).toContain('Looking…');
    await answer(preview, {
      ...plan(['/m/a/1.mp3', '/m/a/2.mp3', '/m/b/3.mp3']),
      totalSize: 2_340_000_000,
    });
    expect(text()).toContain('3 files, 2.3 GB');
    expect(text()).toContain('3.mp3');
    expect(primary().textContent?.trim()).toBe('Import 3 files');
    expect(primary().disabled).toBe(false);

    await type('/m/c');
    expect(primary().disabled).toBe(true);
    await debounce();
    const older = http.expectOne(isIntake);
    await type('/m/d');
    await answer(older, plan(['/m/c/1.mp3'], 'old'));
    expect(primary().disabled).toBe(true);
    await debounce();
    const names = [1, 2, 3, 4, 5, 6, 7].map((n) => `/m/d/${n}.mp3`);
    await answer(http.expectOne(isIntake), plan(names, 't2'));
    expect(text()).toContain('7 files, 12.3 MB');
    expect(text()).toContain('5.mp3');
    expect(text()).not.toContain('6.mp3');
    expect(text()).toContain('and 2 more');

    primary().click();
    await settle();
    const apply = http.expectOne(isIntake);
    expect(apply.request.body).toEqual({
      paths: ['/m/d'],
      dryRun: false,
      planToken: 't2',
    });
    await answer(apply, { jobId: 'j1' }, 202);
    expect(closed).toEqual(['j1']);
  });

  it('S8.5.2: one step, one file or none', async () => {
    await open();
    await type('/m/a');
    await debounce();
    await answer(http.expectOne(isIntake), plan(['/m/a/1.mp3']));
    expect(primary().textContent?.trim()).toBe('Import 1 file');
    await type('/m/empty');
    await debounce();
    await answer(http.expectOne(isIntake), plan([]));
    expect(text()).toContain('No audio files found');
    expect(primary().disabled).toBe(true);
    await type('  \n');
    await debounce();
    http.expectNone(isIntake);
  });

  it('S8.5.2: refused', async () => {
    await open();
    await type('/library');
    await debounce();
    await refuse(
      http.expectOne(isIntake),
      'invalid-source',
      '/library is inside a managed folder',
    );
    expect(dialog().querySelector('rnf-field')?.textContent).toContain(
      '/library is inside a managed folder',
    );
    expect(textarea().getAttribute('aria-invalid')).toBe('true');
    expect(primary().disabled).toBe(true);
  });

  it('S8.5.2: stale', async () => {
    await open();
    await type('/m/a');
    await debounce();
    await answer(http.expectOne(isIntake), plan(['/m/a/1.mp3']));
    primary().click();
    await settle();
    await refuse(http.expectOne(isIntake), 'plan-stale', 'Stale');
    expect(text()).toContain('The files changed. Check and import again.');
    const again = http.expectOne(isIntake);
    expect(again.request.body).toEqual({ paths: ['/m/a'], dryRun: true });
    await answer(again, plan(['/m/a/1.mp3', '/m/a/2.mp3'], 't2'));
    expect(primary().textContent?.trim()).toBe('Import 2 files');
    expect(primary().disabled).toBe(false);
    expect(closed).toEqual([]);
  });

  it('S8.5.2: recent folders', async () => {
    for (let n = 1; n <= 6; n++) {
      await open();
      await type(`/m/${n}`);
      await debounce();
      await answer(http.expectOne(isIntake), plan([`/m/${n}/1.mp3`]));
      primary().click();
      await settle();
      await answer(http.expectOne(isIntake), { jobId: `j${n}` }, 202);
    }
    await open();
    expect(recent()).toEqual(['/m/6', '/m/5', '/m/4', '/m/3', '/m/2']);
    const choose = async () => {
      buttons()
        .find((b) => b.textContent?.trim() === '/m/4')!
        .click();
      await settle();
    };
    await choose();
    await choose();
    expect(textarea().value).toBe('/m/4');
    await debounce();
    const preview = http.expectOne(isIntake);
    expect(preview.request.body).toEqual({ paths: ['/m/4'], dryRun: true });
    await answer(preview, plan(['/m/4/1.mp3']));
  });

  it('S8.5.2: recent folders, broken stored value', async () => {
    TestBed.inject(LocalStorageService).trySetJSON('intake.recent', [1, 2]);
    await open();
    expect(dialog().querySelector('[data-testid=recent]')).toBeNull();
  });
});
