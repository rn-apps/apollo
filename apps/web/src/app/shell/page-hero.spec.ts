import { Component } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { PageHero } from './page-hero';

@Component({
  imports: [PageHero],
  template: '<app-page-hero title="Björk" />',
})
class Host {}

describe('page hero', () => {
  it('S2.5.4: breadcrumb trail', async () => {
    TestBed.configureTestingModule({
      providers: [provideRouter([{ path: '**', component: Host }])],
    });
    const harness = await RouterTestingHarness.create();
    await harness.navigateByUrl('/library/artists/Bj%C3%B6rk');
    const el = harness.routeNativeElement as HTMLElement;
    const items = [...el.querySelectorAll('nav[aria-label="Breadcrumb"] li')];
    expect(items).toHaveLength(3);
    expect(items[0].querySelector('a')).toBeNull();
    expect(items[0].querySelector('span')?.textContent?.trim()).toBe('Library');
    const artists = items[1].querySelector('a');
    expect(artists?.textContent?.trim()).toBe('Artists');
    expect(artists?.getAttribute('href')).toBe('/library/artists');
    const last = items[2].querySelector('span');
    expect(last?.textContent?.trim()).toBe('Björk');
    expect(last?.getAttribute('aria-current')).toBe('page');
    expect(el.querySelector('h1')?.textContent?.trim()).toBe('Björk');
  });
});
