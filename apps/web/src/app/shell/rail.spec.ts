import { Component, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import type { StatusFrame } from '../core/live/frames';
import { LiveState } from '../core/live/live-state';
import { NAV_ITEMS } from './navigation';
import { Rail } from './rail';

@Component({ template: '' })
class Dummy {}

const live = {
  status: signal<StatusFrame | null>(null),
  connection: signal<'open' | 'reconnecting' | 'closed'>('open'),
};

describe('rail', () => {
  beforeEach(() =>
    TestBed.configureTestingModule({
      providers: [
        provideRouter([{ path: '**', component: Dummy }]),
        { provide: LiveState, useValue: live },
      ],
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

  it('S2.8.5: backend health', () => {
    const fixture = TestBed.createComponent(Rail);
    const shows = (
      connection: 'open' | 'reconnecting' | 'closed',
      health: StatusFrame['health'] | null,
    ) => {
      live.connection.set(connection);
      live.status.set(
        health ? { worker: { state: 'running', held: 0 }, health } : null,
      );
      fixture.detectChanges();
      const foot = (fixture.nativeElement as HTMLElement).querySelector(
        '[data-testid="backend-health"]',
      )!;
      return [
        foot.textContent?.trim(),
        [...foot.querySelector('i')!.classList].find((c) =>
          c.startsWith('bg-'),
        ),
      ];
    };
    expect(shows('open', null)).toEqual(['Checking backend…', 'bg-neutral']);
    expect(shows('open', 'ok')).toEqual(['Backend healthy', 'bg-success']);
    expect(shows('open', 'degraded')).toEqual([
      'Backend degraded',
      'bg-warning',
    ]);
    expect(shows('open', 'error')).toEqual(['Backend error', 'bg-danger']);
    expect(shows('reconnecting', 'ok')).toEqual([
      'Reconnecting…',
      'bg-warning',
    ]);
    expect(shows('closed', 'ok')).toEqual(['Backend offline', 'bg-danger']);
  });
});
