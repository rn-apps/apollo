import { TestbedHarnessEnvironment } from '@angular/cdk/testing/testbed';
import { Component } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { GridHarness } from '@rn-forge/ng-tailwind/testing';
import { FacetRow } from './facet-sort';
import { FacetView } from './facet-view';

const ROWS: FacetRow[] = [
  { value: 'Rock', count: 5063 },
  { value: 'Films', count: 3992 },
  { value: 'ábba tribute', count: 12 },
  { value: 'Crossover', count: 588 },
  { value: 'Blues', count: 588 },
];

@Component({
  imports: [FacetView],
  template: `<app-facet-view
    style="display: block; height: 300px"
    [rows]="rows"
    [variant]="variant"
    [label]="label"
    [link]="link" />`,
})
class Host {
  static setup: Partial<Host> = {};
  rows: FacetRow[] = ROWS;
  variant: 'list' | 'table' = 'table';
  label = 'genres';
  link = (v: string) => '/genres/' + encodeURIComponent(v);

  constructor() {
    Object.assign(this, Host.setup);
  }
}

async function settle(fixture: ComponentFixture<unknown>, rounds = 3) {
  for (let i = 0; i < rounds; i++) {
    fixture.detectChanges();
    await fixture.whenStable();
  }
}

async function mount(setup: Partial<Host>) {
  TestBed.configureTestingModule({ providers: [provideRouter([])] });
  Host.setup = setup;
  const fixture = TestBed.createComponent(Host);
  await settle(fixture);
  const grid = await TestbedHarnessEnvironment.harnessForFixture(
    fixture,
    GridHarness,
  );
  return { fixture, el: fixture.nativeElement as HTMLElement, grid };
}

function shown(el: HTMLElement) {
  return Array.from(
    el.querySelectorAll<HTMLAnchorElement>('[data-testid=facet-link]'),
  ).map((a) => {
    const row = a.closest('li, [role=row]');
    const count = row?.querySelector('[data-testid=facet-count]');
    return {
      value: a.textContent?.trim(),
      href: a.getAttribute('href'),
      count: Number(count?.textContent),
    };
  });
}

const values = (el: HTMLElement) => shown(el).map((r) => r.value);
const BY_COUNT_DESC = ['Rock', 'Films', 'Crossover', 'Blues', 'ábba tribute'];
const ASC = ['ábba tribute', 'Blues', 'Crossover', 'Films', 'Rock'];

describe('facet view', () => {
  beforeAll(() => {
    HTMLElement.prototype.scrollTo ??= () => undefined;
  });

  it('S4.6.1: variants', async () => {
    const expected = [
      { value: 'Rock', count: 5063 },
      { value: 'Films', count: 3992 },
      { value: 'Crossover', count: 588 },
      { value: 'Blues', count: 588 },
      { value: 'ábba tribute', count: 12 },
    ].map((r) => ({ ...r, href: '/genres/' + encodeURIComponent(r.value) }));
    for (const variant of ['list', 'table'] as const) {
      TestBed.resetTestingModule();
      const { el } = await mount({ variant });
      expect(shown(el)).toEqual(expected);
      const headers = Array.from(
        el.querySelectorAll('[role=columnheader]'),
      ).map((h) => h.textContent?.trim());
      if (variant === 'list') expect(headers).toEqual([]);
      else expect(headers.length).toBe(2);
    }
  });

  it('S4.6.1: sort (headers)', async () => {
    const { fixture, el, grid } = await mount({ variant: 'table' });
    expect(await grid.getSort('Tracks')).toBe('descending');
    expect(await grid.getSort('Name')).toBe('none');

    const click = async (header: string) => {
      await grid.sortBy(header);
      await settle(fixture);
    };

    await click('Tracks');
    expect(await grid.getSort('Tracks')).toBe('ascending');
    expect(values(el)).toEqual(ASC);
    await click('Name');
    expect(await grid.getSort('Name')).toBe('ascending');
    expect(values(el)).toEqual(ASC);
    await click('Name');
    expect(await grid.getSort('Name')).toBe('descending');
    expect(values(el)).toEqual(BY_COUNT_DESC);
    await click('Tracks');
    expect(await grid.getSort('Tracks')).toBe('descending');
    expect(values(el)).toEqual(BY_COUNT_DESC);
    await click('Tracks');
    expect(await grid.getSort('Tracks')).toBe('ascending');
    expect(values(el)).toEqual(ASC);
    await click('Tracks');
    expect(await grid.getSort('Tracks')).toBe('descending');
    expect(values(el)).toEqual(BY_COUNT_DESC);
  });

  it('S4.6.1: filter', async () => {
    const { fixture, el } = await mount({ variant: 'table' });
    expect(el.querySelector('rnf-field label')?.textContent?.trim()).toBe(
      'Filter genres',
    );
    const input = el.querySelector<HTMLInputElement>('input[type=search]')!;
    input.value = 'cr';
    input.dispatchEvent(new Event('input'));
    await settle(fixture);
    expect(values(el)).toEqual(['Crossover']);
    input.value = '';
    input.dispatchEvent(new Event('input'));
    await settle(fixture);
    expect(values(el)).toEqual(BY_COUNT_DESC);
  });

  it('S4.6.1: empty', async () => {
    for (const variant of ['list', 'table'] as const) {
      TestBed.resetTestingModule();
      const { el } = await mount({ variant, rows: [] });
      expect(
        el.querySelector('[data-testid=facet-empty]')?.textContent?.trim(),
      ).toBe('No genres indexed');
      expect(el.querySelector('rnf-grid, ul, input')).toBeNull();
    }
  });
});
