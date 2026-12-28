import { TestBed } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import { provideRnfToasts } from '@rn-forge/ng-tailwind';
import { BUILT_SECTIONS } from './navigation';
import { Shell } from './shell';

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
      ],
    });
    el = render(700);
    expect(el.querySelector('app-rail')).toBeNull();
    const links = [...el.querySelectorAll('[data-testid="tab-bar"] a')];
    expect(links.map((a) => a.getAttribute('href'))).toEqual([
      '/',
      '/library',
      '/jobs',
      '/settings',
    ]);
    expect(links.map((a) => a.textContent?.trim())).toEqual([
      'Home',
      'Songs',
      'Jobs',
      'Settings',
    ]);
  });

  it('S2.5.6: hidden (tab bar)', () => {
    const el = render(700);
    const hrefs = [...el.querySelectorAll('[data-testid="tab-bar"] a')].map(
      (a) => a.getAttribute('href'),
    );
    expect(hrefs).not.toContain('/playlists');
  });

  it('S2.5.4: tab bar active', async () => {
    TestBed.configureTestingModule({
      providers: [
        provideRouter([{ path: '**', children: [] }]),
        provideRnfToasts({ closeLabel: 'Dismiss' }),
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
});
