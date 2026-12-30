import { Dialog } from '@angular/cdk/dialog';
import { provideHttpClient } from '@angular/common/http';
import {
  HttpTestingController,
  provideHttpClientTesting,
  TestRequest,
} from '@angular/common/http/testing';
import { ApplicationInitStatus, ApplicationRef, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { provideRnForgeCoreConfig } from '@rn-forge/ng/core';
import { provideApiClient } from '../../core/api-client';
import { LiveState } from '../../core/live/live-state';
import { DownloadDialog } from './download-dialog';

describe('download dialog', () => {
  let http: HttpTestingController;
  let el: HTMLElement;

  const settle = async () => {
    for (let i = 0; i < 4; i++) {
      TestBed.tick();
      await TestBed.inject(ApplicationRef).whenStable();
    }
    await new Promise((r) => setTimeout(r));
    TestBed.tick();
  };

  beforeEach(async () => {
    TestBed.configureTestingModule({
      providers: [
        provideRouter([]),
        provideHttpClient(),
        provideHttpClientTesting(),
        ...provideApiClient(),
        provideRnForgeCoreConfig({ appName: 'apollo' }),
        { provide: LiveState, useValue: { lastFrames: signal(new Map()) } },
      ],
    });
    await TestBed.inject(ApplicationInitStatus).donePromise;
    http = TestBed.inject(HttpTestingController);
    TestBed.inject(Dialog).open(DownloadDialog);
    await settle();
    el = document.body.querySelector('app-download-dialog')!;
  });

  afterEach(() => TestBed.inject(Dialog).closeAll());

  const buttons = () => Array.from(el.querySelectorAll('button'));
  const button = (text: string) =>
    buttons().find((b) => b.textContent?.trim() === text)!;
  const remove = (n: number) =>
    el.querySelector<HTMLButtonElement>(`button[aria-label="Remove URL ${n}"]`);
  const inputs = () => Array.from(el.querySelectorAll('input'));
  const labels = () =>
    Array.from(el.querySelectorAll('label')).map((l) => l.textContent?.trim());

  const footer = () =>
    el.querySelector('[rnfModalActions]')!.textContent?.trim();

  const press = async (b: HTMLButtonElement) => {
    b.click();
    await settle();
  };

  const type = async (n: number, value: string) => {
    const input = inputs()[n - 1];
    input.value = value;
    input.dispatchEvent(new Event('input'));
    await settle();
  };

  const fill = async (...urls: string[]) => {
    for (const [i, url] of urls.entries()) {
      if (i > 0) await press(button('+ Add URL'));
      await type(i + 1, url);
    }
  };

  /** The one request in flight, after checking it asks for `url`. */
  const request = (url: string): TestRequest => {
    const req = http.expectOne(
      (r) => r.method === 'POST' && r.url.endsWith('/v1/jobs'),
    );
    expect(req.request.body).toEqual({ type: 'download', payload: { url } });
    return req;
  };

  const accept = async (req: TestRequest, jobId: string) => {
    req.flush({ jobId }, { status: 202, statusText: 'Accepted' });
    await settle();
  };

  const links = () =>
    Array.from(el.querySelectorAll('app-job-progress a')).map((a) =>
      a.getAttribute('href'),
    );

  it('S9.3.1: rows', async () => {
    expect(labels()).toEqual(['URL 1']);
    expect(remove(1)).toBeNull();
    expect(button('Queue downloads').disabled).toBe(true);
    expect(footer()).toContain('Cancel');

    await press(button('+ Add URL'));
    expect(labels()).toEqual(['URL 1', 'URL 2']);
    expect(button('Queue downloads').disabled).toBe(true);
    expect(remove(2)!.textContent?.trim()).toBe('−');

    await type(1, 'https://example.com/a');
    await type(2, 'https://example.com/b');
    expect(button('Queue downloads').disabled).toBe(false);
    await press(remove(2)!);
    expect(labels()).toEqual(['URL 1']);
    expect(inputs()[0].value).toBe('https://example.com/a');
    expect(remove(1)).toBeNull();
  });

  it('S9.3.1: queue', async () => {
    await fill(
      'https://example.com/a',
      '',
      'https://example.com/b',
      'https://example.com/c',
    );
    await press(button('Queue downloads'));
    await accept(request('https://example.com/a'), 'j1');
    await accept(request('https://example.com/b'), 'j2');
    await accept(request('https://example.com/c'), 'j3');

    expect(links()).toEqual(['/jobs/j1', '/jobs/j2', '/jobs/j3']);
    expect(inputs()).toEqual([]);
    expect(button('+ Add URL')).toBeUndefined();
    expect(button('Queue downloads')).toBeUndefined();
    expect(footer()).toBe('Close');
  });

  it('S9.3.1: refused', async () => {
    await fill(
      'https://example.com/a',
      'ftp://example.com/b',
      'https://example.com/c',
    );
    await press(button('Queue downloads'));
    await accept(request('https://example.com/a'), 'j1');
    request('ftp://example.com/b').flush(
      {
        type: '/problems/validation',
        title: 'Invalid',
        status: 422,
        detail: '1 invalid field(s)',
        errors: [
          { pointer: 'payload.url', detail: 'must be an http or https URL' },
        ],
      },
      {
        status: 422,
        statusText: 'Unprocessable Content',
        headers: { 'Content-Type': 'application/problem+json' },
      },
    );
    await settle();
    await accept(request('https://example.com/c'), 'j3');

    expect(links()).toEqual(['/jobs/j1', '/jobs/j3']);
    expect(labels()).toEqual(['URL 1']);
    expect(inputs()[0].value).toBe('ftp://example.com/b');
    const field = el.querySelector('rnf-field')!;
    expect(field.textContent).toContain('must be an http or https URL');
    expect(field.textContent).not.toContain('1 invalid field(s)');
    expect(footer()).toContain('Close');
  });

  it('S9.3.1: hint', () => {
    expect(el.textContent).toContain(
      'Playlist URLs download every entry, up to 200.',
    );
  });
});
