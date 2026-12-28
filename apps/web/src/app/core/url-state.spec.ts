import { Component } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { urlState } from './url-state';

@Component({ template: '' })
class Host {
  readonly state = urlState();
}

describe('url state', () => {
  it('S2.5.4: deep link', async () => {
    TestBed.configureTestingModule({
      providers: [provideRouter([{ path: 'library', component: Host }])],
    });
    const harness = await RouterTestingHarness.create();
    const host = await harness.navigateByUrl(
      '/library?q=genres:jazz&sort=year-',
      Host,
    );
    const { q, sort, view, item } = host.state;
    expect(q()).toBe('genres:jazz');
    expect(sort()).toBe('year-');
    expect(view()).toBeNull();
    expect(item()).toBeNull();

    q.set('artist:bjork');
    await harness.fixture.whenStable();
    const url = decodeURIComponent(TestBed.inject(Router).url);
    expect(url).toContain('q=artist:bjork');
    expect(url).toContain('sort=year-');
    expect(harness.routeDebugElement?.componentInstance).toBe(host);
  });

  it('S5.1.6: quick filter params', async () => {
    TestBed.configureTestingModule({
      providers: [provideRouter([{ path: 'library', component: Host }])],
    });
    const harness = await RouterTestingHarness.create();
    const host = await harness.navigateByUrl(
      '/library?genre=Rock&artist=Ann',
      Host,
    );
    expect(host.state.genre()).toBe('Rock');
    expect(host.state.artist()).toBe('Ann');
  });
});
