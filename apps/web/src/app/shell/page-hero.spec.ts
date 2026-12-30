import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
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

@Component({
  imports: [PageHero],
  template: `<app-page-hero title="Björk">
    <span heroMeta>Some context</span>
    <button heroActions type="button">Act</button>
  </app-page-hero>`,
})
class Filled {}

@Component({
  imports: [PageHero],
  template: `<app-page-hero title="Björk">
    <div heroActions>
      <button type="button">A</button><button type="button">B</button>
    </div>
  </app-page-hero>`,
})
class Grouped {}

async function mount(component: typeof Host) {
  TestBed.configureTestingModule({
    providers: [provideRouter([{ path: '**', component }])],
  });
  const harness = await RouterTestingHarness.create();
  await harness.navigateByUrl('/library');
  harness.detectChanges();
  return harness.routeNativeElement as HTMLElement;
}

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

  it('S2.8.1: gradient', async () => {
    const header = (await mount(Host)).querySelector('header');
    expect(header?.classList).toContain('bg-(image:--apollo-hero-bg)');
    expect(header?.classList).not.toContain('bg-surface-1');
    const css = readFileSync(
      join(process.cwd(), 'apps/web/src/styles/theme-apollo.css'),
      'utf8',
    );
    const value = /--apollo-hero-bg:\s*([^;]+);/.exec(css)?.[1] ?? '';
    expect(value.replace(/\s+/g, ' ')).toMatch(/^linear-gradient\( ?115deg,/);
    expect(value).toContain('var(--apollo-hero-1)');
    expect(value).toContain('var(--apollo-hero-2)');
  });

  it('S2.8.1: meta line', async () => {
    const el = await mount(Filled);
    const header = el.querySelector('header') as HTMLElement;
    const order = [...header.querySelectorAll('h1, [heroMeta], button')].map(
      (node) => node.textContent?.trim(),
    );
    expect(order).toEqual(['Björk', 'Some context', 'Act']);
    expect(
      header.querySelector('[data-testid=hero-meta]')?.textContent?.trim(),
    ).toBe('Some context');

    TestBed.resetTestingModule();
    const bare = await mount(Host);
    const meta = bare.querySelector('[data-testid=hero-meta]');
    expect(meta).not.toBeNull();
    expect(
      [...(meta?.childNodes ?? [])].filter(
        (node) => node.nodeType !== Node.COMMENT_NODE,
      ),
    ).toEqual([]);
  });

  it('S2.8.2: pills', async () => {
    const el = await mount(Filled);
    const slot = el.querySelector('[data-testid=hero-actions]');
    expect(slot?.querySelector('button')?.textContent?.trim()).toBe('Act');
    expect(
      slot?.classList.contains('[--rnf-radius-control:var(--rnf-radius-pill)]'),
    ).toBe(true);
  });

  it('S2.9.1: hero actions (style)', async () => {
    const el = await mount(Filled);
    const slot = el.querySelector('[data-testid=hero-actions]');
    for (const [name, token] of [
      ['--rnf-button-bg', '--apollo-hero-action-bg'],
      ['--rnf-button-bg-hover', '--apollo-hero-action-bg-hover'],
      ['--rnf-button-edge', '--apollo-hero-action-edge'],
    ]) {
      expect(slot?.classList).toContain(
        `[&_[data-variant=secondary]]:[${name}:var(${token})]`,
      );
    }
  });

  it('S2.9.5: spacing', async () => {
    const el = await mount(Grouped);
    const slot = el.querySelector('[data-testid=hero-actions]') as HTMLElement;
    for (const name of [
      'flex',
      'flex-wrap',
      'items-center',
      'gap-3',
      '[&>div]:contents',
    ]) {
      expect(slot.classList).toContain(name);
    }
    expect(slot.children).toHaveLength(1);
    const group = slot.children[0];
    expect(group.tagName).toBe('DIV');
    expect(group.hasAttribute('class')).toBe(false);
    expect(group.querySelectorAll('button')).toHaveLength(2);
  });

  it('S2.9.5: one place', () => {
    const root = join(process.cwd(), 'apps/web/src/app');
    const tags = readdirSync(root, { recursive: true, encoding: 'utf8' })
      .filter((file) => /\.(ts|html)$/.test(file) && !file.endsWith('.spec.ts'))
      .flatMap(
        (file) =>
          readFileSync(join(root, file), 'utf8').match(
            /<[\w-]+[^<>]*\sheroActions\b[^<>]*>/g,
          ) ?? [],
      );
    expect(tags.length).toBeGreaterThan(10);
    expect(
      tags.filter((tag) => /\s(\[class[^\]]*\]|\[ngClass\]|class)=/.test(tag)),
    ).toEqual([]);
  });
});
