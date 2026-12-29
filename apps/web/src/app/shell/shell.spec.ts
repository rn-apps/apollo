import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import { provideRnfToasts } from '@rn-forge/ng-tailwind';
import { LiveState } from '../core/live/live-state';
import { BUILT_SECTIONS } from './navigation';
import { Shell } from './shell';

const live = {
  status: signal(null),
  jobs: signal(new Map()),
  connection: signal('open'),
  lastFrames: signal(new Map()),
};

const render = (width: number) => {
  Object.defineProperty(window, 'innerWidth', {
    configurable: true,
    value: width,
  });
  window.dispatchEvent(new Event('resize'));
  const fixture = TestBed.createComponent(Shell);
  fixture.detectChanges();
  return fixture.nativeElement as HTMLElement;
};

describe('shell', () => {
  beforeEach(() =>
    TestBed.configureTestingModule({
      providers: [
        provideRouter([]),
        provideRnfToasts({ closeLabel: 'Dismiss' }),
        { provide: LiveState, useValue: live },
      ],
    }),
  );

  // Spec files share one window.
  afterEach(() => {
    Object.defineProperty(window, 'innerWidth', {
      configurable: true,
      value: 1024,
    });
  });

  it('S2.5.2: breakpoints', () => {
    let el = render(1280);
    expect(el.querySelector('[data-layout]')?.getAttribute('data-layout')).toBe(
      'full',
    );
    const rail = el.querySelector('app-rail');
    expect(rail).not.toBeNull();
    expect(rail?.querySelector('.sr-only')).toBeNull();
    const songs = [...el.querySelectorAll('app-rail a span')].find(
      (s) => s.textContent?.trim() === 'Songs',
    );
    expect(songs).toBeDefined();
    expect(songs?.classList.contains('sr-only')).toBe(false);
    expect(el.querySelector('[data-testid="tab-bar"]')).toBeNull();
    TestBed.resetTestingModule();

    TestBed.configureTestingModule({
      providers: [
        provideRouter([]),
        provideRnfToasts({ closeLabel: 'Dismiss' }),
        { provide: LiveState, useValue: live },
      ],
    });
    el = render(1000);
    expect(el.querySelector('[data-layout]')?.getAttribute('data-layout')).toBe(
      'icons',
    );
    const anchors = [...el.querySelectorAll('app-rail nav a')];
    expect(anchors.length).toBeGreaterThan(0);
    expect(anchors.every((a) => !!a.getAttribute('title'))).toBe(true);
    expect(el.querySelectorAll('app-rail nav a span.sr-only').length).toBe(
      anchors.length,
    );
    TestBed.resetTestingModule();

    TestBed.configureTestingModule({
      providers: [
        provideRouter([]),
        provideRnfToasts({ closeLabel: 'Dismiss' }),
        { provide: LiveState, useValue: live },
      ],
    });
    el = render(700);
    expect(el.querySelector('app-rail')).toBeNull();
    const links = [...el.querySelectorAll('[data-testid="tab-bar"] a')];
    expect(links.map((a) => a.getAttribute('href'))).toEqual([
      '/',
      '/library',
      '/playlists',
      '/jobs',
      '/settings',
    ]);
    expect(links.map((a) => a.textContent?.trim())).toEqual([
      'Home',
      'Songs',
      'Playlists',
      'Jobs',
      'Settings',
    ]);
  });

  it('S2.5.6: hidden (tab bar)', () => {
    const el = render(700);
    const hrefs = [...el.querySelectorAll('[data-testid="tab-bar"] a')].map(
      (a) => a.getAttribute('href'),
    );
    expect(hrefs).toContain('/playlists');
  });

  it('S2.5.4: tab bar active', async () => {
    TestBed.configureTestingModule({
      providers: [
        provideRouter([{ path: '**', children: [] }]),
        provideRnfToasts({ closeLabel: 'Dismiss' }),
        { provide: LiveState, useValue: live },
      ],
    });
    await TestBed.inject(Router).navigateByUrl('/jobs/x');
    const el = render(700);
    const current = [
      ...el.querySelectorAll('[data-testid="tab-bar"] a[aria-current="page"]'),
    ];
    expect(current.map((a) => a.textContent?.trim())).toEqual(['Jobs']);
  });

  it('S2.8.3: active item (tab bar)', async () => {
    TestBed.configureTestingModule({
      providers: [
        provideRouter([{ path: '**', children: [] }]),
        provideRnfToasts({ closeLabel: 'Dismiss' }),
        { provide: LiveState, useValue: live },
      ],
    });
    await TestBed.inject(Router).navigateByUrl('/jobs/x');
    const el = render(700);
    const links = [...el.querySelectorAll('[data-testid="tab-bar"] a')];
    const jobs = links.find((a) => a.textContent?.trim() === 'Jobs')!;
    expect(jobs.classList).toContain('text-accent');
    expect([...jobs.classList].filter((c) => c.startsWith('bg-'))).toEqual([]);
    for (const a of links.filter((l) => l !== jobs)) {
      expect(a.classList).toContain('text-muted');
      expect(a.classList).not.toContain('text-accent');
    }
  });

  it('S2.8.5: menu button', async () => {
    expect(
      render(1000).querySelector('[data-testid="menu-button"]'),
    ).toBeNull();
    const button = render(700).querySelector<HTMLButtonElement>(
      '[data-testid="menu-button"]',
    )!;
    expect(button.getAttribute('aria-label')).toBe('Open menu');
    button.click();
    await vi.waitFor(() => {
      TestBed.tick();
      const options = [...document.body.querySelectorAll('[role="option"]')];
      expect(options.map((o) => o.textContent?.trim())).toEqual(
        BUILT_SECTIONS.flatMap((s) => s.items.map((i) => i.label)),
      );
      expect(
        options.map((o) =>
          [...o.querySelectorAll('path')].map((p) => p.getAttribute('d')),
        ),
      ).toEqual(BUILT_SECTIONS.flatMap((s) => s.items.map((i) => i.icon)));
    });
  });

  it('S2.8.7: full width', () => {
    for (const width of [1280, 1000]) {
      TestBed.resetTestingModule();
      TestBed.configureTestingModule({
        providers: [
          provideRouter([]),
          provideRnfToasts({ closeLabel: 'Dismiss' }),
          { provide: LiveState, useValue: live },
        ],
      });
      const el = render(width);
      const root = el.querySelector('[data-layout]')!;
      const footer = el.querySelector('app-bottom-bar')!;
      const body = el.querySelector('[data-testid="shell-body"]')!;
      expect(footer.parentElement).toBe(root);
      expect(
        body.compareDocumentPosition(footer) & Node.DOCUMENT_POSITION_FOLLOWING,
      ).toBeTruthy();
      expect(body.querySelector('app-rail')).not.toBeNull();
      expect(body.querySelector('main')).not.toBeNull();
      expect(body.contains(footer)).toBe(false);
      expect(el.querySelector('aside')!.classList).not.toContain('h-dvh');
    }
  });

  it('S2.8.7: above the tab bar', () => {
    const el = render(390);
    const order = [
      'main',
      '[data-testid="menu-button"]',
      'app-bottom-bar',
      '[data-testid="tab-bar"]',
    ].map((selector) => el.querySelector(selector)!);
    for (let i = 1; i < order.length; i++) {
      expect(
        order[i - 1].compareDocumentPosition(order[i]) &
          Node.DOCUMENT_POSITION_FOLLOWING,
      ).toBeTruthy();
    }
  });

  it('S2.8.7: one player', () => {
    const resize = (width: number) => {
      Object.defineProperty(window, 'innerWidth', {
        configurable: true,
        value: width,
      });
      window.dispatchEvent(new Event('resize'));
    };
    resize(1280);
    const fixture = TestBed.createComponent(Shell);
    fixture.detectChanges();
    const el = fixture.nativeElement as HTMLElement;
    const audio = el.querySelector('audio');
    expect(audio).not.toBeNull();
    for (const width of [1000, 390, 1280]) {
      resize(width);
      fixture.detectChanges();
      expect(el.querySelector('audio')).toBe(audio);
    }
  });
});
