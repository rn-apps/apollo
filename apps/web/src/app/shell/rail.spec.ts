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

  for (const compact of [false, true]) {
    it(`S2.8.3: active item (compact ${compact})`, async () => {
      const fixture = TestBed.createComponent(Rail);
      fixture.componentRef.setInput('compact', compact);
      fixture.detectChanges();
      await TestBed.inject(Router).navigateByUrl('/library/genres');
      fixture.detectChanges();
      const classes = (fixture.nativeElement as HTMLElement).querySelector(
        'nav a[href="/library/genres"]',
      )!.classList;
      expect(classes).toContain('text-accent');
      expect(classes).toContain('bg-(--apollo-nav-active-bg)');
      expect(classes).not.toContain('text-muted');
      expect(classes).not.toContain('bg-surface-2');
      expect(classes).not.toContain('hover:bg-surface-2');
    });
  }

  it('S2.8.3: not colour alone', async () => {
    const fixture = TestBed.createComponent(Rail);
    fixture.detectChanges();
    await TestBed.inject(Router).navigateByUrl('/library/genres');
    fixture.detectChanges();
    const el = fixture.nativeElement as HTMLElement;
    const current = [...el.querySelectorAll('a[aria-current="page"]')];
    expect(current).toHaveLength(1);
    expect([...el.querySelectorAll('a.text-accent')]).toEqual(current);
    for (const a of el.querySelectorAll('nav a')) {
      if (a !== current[0]) {
        expect(a.classList).toContain('hover:bg-surface-2');
      }
    }
  });

  it('S2.8.6: rail has no health', () => {
    for (const compact of [false, true]) {
      const fixture = TestBed.createComponent(Rail);
      fixture.componentRef.setInput('compact', compact);
      fixture.detectChanges();
      expect(
        (fixture.nativeElement as HTMLElement).querySelector(
          '[data-testid="backend-health"]',
        ),
      ).toBeNull();
    }
  });
});
