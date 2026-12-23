import { provideHttpClient } from '@angular/common/http';
import {
  HttpTestingController,
  provideHttpClientTesting,
} from '@angular/common/http/testing';
import { ApplicationInitStatus } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideApiClient } from '../../core/api-client';
import { Home } from './home';

describe('Home', () => {
  let http: HttpTestingController;

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [Home],
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        ...provideApiClient(),
      ],
    }).compileComponents();
    await TestBed.inject(ApplicationInitStatus).donePromise;
    http = TestBed.inject(HttpTestingController);
  });

  afterEach(() => http.verify());

  const root = (fixture: ComponentFixture<Home>) =>
    fixture.nativeElement as HTMLElement;
  const status = (fixture: ComponentFixture<Home>) =>
    root(fixture)
      .querySelector('[data-testid="api-status"]')
      ?.textContent?.trim();
  const retryButton = (fixture: ComponentFixture<Home>) =>
    root(fixture).querySelector('[data-testid="retry"]');
  const settle = async (fixture: ComponentFixture<Home>) => {
    await new Promise((resolve) => setTimeout(resolve));
    await fixture.whenStable();
  };
  const expectLivez = async () => {
    await new Promise((resolve) => setTimeout(resolve));
    const req = http.expectOne('/livez');
    expect(req.request.method).toBe('GET');
    return req;
  };

  it('S2.7.1: shows the Apollo brand', async () => {
    const fixture = TestBed.createComponent(Home);
    fixture.detectChanges();
    (await expectLivez()).flush({ status: 'pass' });
    await settle(fixture);
    expect(root(fixture).querySelector('h1')?.textContent?.trim()).toBe(
      'Apollo',
    );
    expect(root(fixture).querySelector('img')?.getAttribute('src')).toBe(
      'icon.svg',
    );
  });

  it('S2.7.1: reflects API reachability — Connecting before the response', async () => {
    const fixture = TestBed.createComponent(Home);
    fixture.detectChanges();
    const req = await expectLivez();
    expect(status(fixture)).toBe('Connecting…');
    expect(retryButton(fixture)).toBeNull();
    req.flush({ status: 'pass' });
    await settle(fixture);
  });

  it('S2.7.1: reflects API reachability — connected on 200 pass', async () => {
    const fixture = TestBed.createComponent(Home);
    fixture.detectChanges();
    (await expectLivez()).flush({ status: 'pass' });
    await settle(fixture);
    expect(status(fixture)).toBe('API connected');
    expect(retryButton(fixture)).toBeNull();
  });

  it('S2.7.1: reflects API reachability — unavailable on a request failure', async () => {
    const fixture = TestBed.createComponent(Home);
    fixture.detectChanges();
    (await expectLivez()).error(new ProgressEvent('error'));
    await settle(fixture);
    expect(status(fixture)).toBe('API unavailable');
    const retry = retryButton(fixture);
    expect(retry).not.toBeNull();
    expect(retry?.classList.contains('rnf-button')).toBe(true);
    expect(retry?.getAttribute('data-variant')).toBe('primary');
  });

  it('S2.7.1: reflects API reachability — unavailable on a 503', async () => {
    const fixture = TestBed.createComponent(Home);
    fixture.detectChanges();
    (await expectLivez()).flush(
      { status: 'fail' },
      { status: 503, statusText: 'Service Unavailable' },
    );
    await settle(fixture);
    expect(status(fixture)).toBe('API unavailable');
  });

  it('S2.7.1: reflects API reachability — unavailable on an unexpected payload', async () => {
    const fixture = TestBed.createComponent(Home);
    fixture.detectChanges();
    (await expectLivez()).flush({ status: 'ok' });
    await settle(fixture);
    expect(status(fixture)).toBe('API unavailable');
  });

  it('S2.7.1: reflects API reachability — Retry recovers', async () => {
    const fixture = TestBed.createComponent(Home);
    fixture.detectChanges();
    (await expectLivez()).error(new ProgressEvent('error'));
    await settle(fixture);
    (retryButton(fixture) as HTMLButtonElement).click();
    fixture.detectChanges();
    await settle(fixture);
    expect(status(fixture)).toBe('Connecting…');
    (await expectLivez()).flush({ status: 'pass' });
    await settle(fixture);
    expect(status(fixture)).toBe('API connected');
    expect(retryButton(fixture)).toBeNull();
  });
});
