import { Component } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import { NAV_ITEMS } from './navigation';
import { Rail } from './rail';

@Component({ template: '' })
class Dummy {}

describe('rail', () => {
  beforeEach(() =>
    TestBed.configureTestingModule({
      providers: [provideRouter([{ path: '**', component: Dummy }])],
    }),
  );

  it('S2.5.2: every nav item is an anchor', () => {
    const fixture = TestBed.createComponent(Rail);
    fixture.detectChanges();
    const hrefs = [
      ...(fixture.nativeElement as HTMLElement).querySelectorAll('nav a'),
    ].map((a) => a.getAttribute('href'));
    for (const item of NAV_ITEMS.filter((i) => !i.unbuilt)) {
      expect(hrefs.filter((h) => h === item.href)).toHaveLength(1);
    }
  });

  it('S2.5.6: hidden (rail)', () => {
    const fixture = TestBed.createComponent(Rail);
    fixture.detectChanges();
    const hrefs = [
      ...(fixture.nativeElement as HTMLElement).querySelectorAll('nav a'),
    ].map((a) => a.getAttribute('href'));
    for (const item of NAV_ITEMS.filter((i) => i.unbuilt)) {
      expect(hrefs).not.toContain(item.href);
    }
  });

  it('S2.5.2: marks the active item', async () => {
    const fixture = TestBed.createComponent(Rail);
    fixture.detectChanges();
    await TestBed.inject(Router).navigateByUrl('/library/genres');
    fixture.detectChanges();
    const current = [
      ...(fixture.nativeElement as HTMLElement).querySelectorAll(
        '[aria-current="page"]',
      ),
    ];
    expect(current).toHaveLength(1);
    expect(current[0].getAttribute('href')).toBe('/library/genres');
  });
});
