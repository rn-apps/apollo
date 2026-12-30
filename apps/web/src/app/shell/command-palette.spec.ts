import { Component, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import { provideCommandRegistry } from '@rn-forge/ng/core';
import { provideRnfToasts } from '@rn-forge/ng-tailwind';
import { LiveState } from '../core/live/live-state';
import { navigationCommands } from './commands';
import { NAV_ITEMS } from './navigation';
import { Shell } from './shell';

@Component({ selector: 'app-test-blank', template: '' })
class Blank {}

describe('command palette', () => {
  it('S2.5.3: opens and navigates', async () => {
    TestBed.configureTestingModule({
      providers: [
        provideRouter([{ path: 'jobs', component: Blank }]),
        provideCommandRegistry({}),
        provideRnfToasts({ closeLabel: 'Dismiss' }),
        {
          provide: LiveState,
          useValue: {
            status: signal(null),
            jobs: signal(new Map()),
            connection: signal('open'),
            lastFrames: signal(new Map()),
          },
        },
      ],
    });
    const fixture = TestBed.createComponent(Shell);
    fixture.detectChanges();
    const settle = async () => {
      fixture.detectChanges();
      await fixture.whenStable();
    };
    await settle();

    const mac = /Mac|iPod|iPhone|iPad/.test(navigator.platform);
    document.dispatchEvent(
      new KeyboardEvent('keydown', {
        key: 'k',
        code: 'KeyK',
        metaKey: mac,
        ctrlKey: !mac,
        bubbles: true,
      }),
    );
    await settle();
    let input = document.body.querySelector<HTMLInputElement>(
      'input[aria-label="Go to…"]',
    );
    if (!input) {
      await settle();
      input = document.body.querySelector<HTMLInputElement>(
        'input[aria-label="Go to…"]',
      );
    }
    expect(input).not.toBeNull();
    input!.value = 'job';
    input!.dispatchEvent(new Event('input', { bubbles: true }));
    await settle();
    await settle();
    expect(
      document.body.querySelector('[role="option"]')?.textContent?.trim(),
    ).toContain('Jobs');

    input!.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }),
    );
    await settle();
    await settle();
    expect(TestBed.inject(Router).url).toBe('/jobs');
  });

  it('S2.5.3: palette entries come from the navigation model', () => {
    TestBed.configureTestingModule({ providers: [provideRouter([])] });
    const commands = navigationCommands(TestBed.inject(Router));
    expect(commands.map((c) => c.label)).toEqual(
      NAV_ITEMS.filter((i) => !i.unbuilt).map((i) => i.label),
    );
  });

  it('S2.5.6: hidden (palette)', () => {
    TestBed.configureTestingModule({ providers: [provideRouter([])] });
    const labels = navigationCommands(TestBed.inject(Router)).map(
      (c) => c.label,
    );
    for (const item of NAV_ITEMS.filter((i) => i.unbuilt)) {
      expect(labels).not.toContain(item.label);
    }
  });
});
