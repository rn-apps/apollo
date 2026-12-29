import { TestbedHarnessEnvironment } from '@angular/cdk/testing/testbed';
import { provideHttpClient } from '@angular/common/http';
import {
  HttpTestingController,
  provideHttpClientTesting,
} from '@angular/common/http/testing';
import { ApplicationInitStatus, Component, signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter, Router, UrlTree } from '@angular/router';
import { provideRnForgeCoreConfig } from '@rn-forge/ng/core';
import { GridHarness } from '@rn-forge/ng-tailwind/testing';
import { provideApiClient } from '../../core/api-client';
import { provideMediaDetails } from '../details/media-details';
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
    [link]="link"
    [field]="field" />`,
})
class Host {
  static setup: Partial<Host> = {};
  rows: FacetRow[] = ROWS;
  variant: 'list' | 'table' = 'table';
  label = 'genres';
  field: string | null = null;
  link = (v: string) => '/genres/' + encodeURIComponent(v);

  constructor() {
    Object.assign(this, Host.setup);
  }
}

@Component({
  imports: [FacetView],
  template: `<app-facet-view
    variant="list"
    label="genres"
    current="Films"
    [rows]="rows()"
    [choosable]="true"
    [filterable]="true"
    (choose)="chosen.push($event)"
    (filterChange)="typed.push($event)" />`,
})
class ChooseHost {
  readonly rows = signal<FacetRow[]>(ROWS);
  readonly chosen: string[] = [];
  readonly typed: string[] = [];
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
      count: Number(count?.textContent?.replace(/,/g, '')),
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

  it('S2.9.1: facet filter', async () => {
    const { el } = await mount({ label: 'artists' });
    const field = el.querySelector('rnf-field')!;
    const input = field.querySelector('input')!;
    expect(input.getAttribute('placeholder')).toBe('Filter artists');
    expect(field.querySelector('label')?.textContent?.trim()).toBe(
      'Filter artists',
    );
    expect(input.labels?.[0]).toBe(field.querySelector('label'));
    expect(field.classList).toContain('max-w-[480px]');
    expect(field.classList).toContain('rnf-field-label-hidden');
  });

  it('S2.9.2: thousands (facet view)', async () => {
    for (const variant of ['list', 'table'] as const) {
      TestBed.resetTestingModule();
      const { el } = await mount({
        variant,
        rows: [{ value: 'Rock', count: 12338 }],
      });
      expect(
        el.querySelector('[data-testid=facet-count]')?.textContent?.trim(),
      ).toBe('12,338');
    }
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

  it('S5.1.6: keyboard', async () => {
    TestBed.configureTestingModule({ providers: [provideRouter([])] });
    const fixture = TestBed.createComponent(ChooseHost);
    await settle(fixture);
    const host = fixture.componentInstance;
    const el = fixture.nativeElement as HTMLElement;
    const buttons = Array.from(el.querySelectorAll('button'));
    expect(buttons.map((b) => b.textContent?.trim())).toEqual(
      ROWS.map((r) => r.value),
    );
    expect(buttons.map((b) => b.getAttribute('aria-pressed'))).toEqual(
      ROWS.map((r) => String(r.value === 'Films')),
    );
    expect(el.querySelector('a')).toBeNull();

    buttons[0].click();
    expect(host.chosen).toEqual(['Rock']);

    const input = () => el.querySelector<HTMLInputElement>('input')!;
    expect(el.querySelector('rnf-field label')?.textContent?.trim()).toBe(
      'Filter genres',
    );
    input().value = 'zz';
    input().dispatchEvent(new Event('input'));
    await settle(fixture);
    expect(host.typed).toEqual(['zz']);
    expect(el.querySelectorAll('button')).toHaveLength(ROWS.length);

    host.rows.set([]);
    await settle(fixture);
    expect(input().value).toBe('zz');
    expect(
      el.querySelector('[data-testid=facet-empty]')?.textContent?.trim(),
    ).toBe('No genres match');
  });

  describe('in the list frame', () => {
    const SPECIAL = 'Rock/Pop (Live)';
    const link = (v: string) =>
      '/genres/' +
      encodeURIComponent(v).replace(/\(/g, '%28').replace(/\)/g, '%29');
    const URL = '/genres/Rock%2FPop%20%28Live%29';
    const rows: FacetRow[] = [
      { value: 'Jazz', count: 10 },
      { value: SPECIAL, count: 5 },
    ];

    const setWidth = (value: number) => {
      Object.defineProperty(window, 'innerWidth', {
        configurable: true,
        value,
      });
      window.dispatchEvent(new Event('resize'));
    };
    afterEach(() => setWidth(1024));

    async function frame(width: number) {
      setWidth(width);
      TestBed.resetTestingModule();
      TestBed.configureTestingModule({
        providers: [
          provideRouter([]),
          provideHttpClient(),
          provideHttpClientTesting(),
          ...provideApiClient(),
          provideRnForgeCoreConfig({ appName: 'apollo' }),
          provideMediaDetails(),
        ],
      });
      await TestBed.inject(ApplicationInitStatus).donePromise;
      const navigate = vi
        .spyOn(TestBed.inject(Router), 'navigateByUrl')
        .mockResolvedValue(true);
      Host.setup = { rows, field: 'genres', link };
      const fixture = TestBed.createComponent(Host);
      await settle(fixture);
      const grid = await TestbedHarnessEnvironment.harnessForFixture(
        fixture,
        GridHarness,
      );
      const el = fixture.nativeElement as HTMLElement;
      /** The row of SPECIAL: fewer tracks, so the second. */
      const row = async () => (await grid.getRows())[1];
      const panel = () => el.querySelector<HTMLElement>('app-details-panel');
      const buttons = () =>
        Array.from(panel()?.querySelectorAll('button') ?? []);
      /** Waits past the panel's load delay and answers the summary. */
      const answer = async () => {
        await settle(fixture);
        await new Promise((r) => setTimeout(r, 200));
        const req = TestBed.inject(HttpTestingController).expectOne((r) =>
          /\/v1\/facets\/genres\/summary(\?|$)/.test(r.url),
        );
        req.flush({
          field: 'genres',
          value: SPECIAL,
          trackCount: 5,
          albumCount: 2,
          totalLength: 605,
        });
        await settle(fixture);
        return req;
      };
      const urls = () =>
        navigate.mock.calls.map(([url]) =>
          TestBed.inject(Router).serializeUrl(url as UrlTree),
        );
      return { fixture, el, row, panel, buttons, answer, urls };
    }

    it('S5.4.3: click shows', async () => {
      const m = await frame(1280);
      await (await m.row()).clickCell(1);
      const req = await m.answer();
      expect(
        new window.URL(
          req.request.urlWithParams,
          'http://apollo.local',
        ).searchParams.get('value'),
      ).toBe(SPECIAL);
      expect(m.panel()!.querySelector('h2')?.textContent?.trim()).toBe(SPECIAL);
      expect(
        Array.from(m.panel()!.querySelectorAll('dl > div')).map((fact) => [
          fact.querySelector('dt')?.textContent?.trim(),
          fact.querySelector('dd')?.textContent?.trim(),
        ]),
      ).toEqual([
        ['Tracks', '5'],
        ['Albums', '2'],
        ['Length', '10:05'],
      ]);
      expect(m.buttons().map((b) => b.textContent?.trim())).toEqual(['Open']);
      expect(m.urls()).toEqual([]);
    });

    it('S5.4.3: opens', async () => {
      type Frame = Awaited<ReturnType<typeof frame>>;
      const gestures: Record<string, (m: Frame) => Promise<void>> = {
        'double-click': async (m) => (await m.row()).doubleClickCell(1),
        enter: async (m) => {
          await (await m.row()).clickCell(1);
          await settle(m.fixture);
          m.el
            .querySelector('[role=row][data-row-index="1"]')!
            .dispatchEvent(
              new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }),
            );
        },
        name: async (m) =>
          Array.from(
            m.el.querySelectorAll<HTMLAnchorElement>(
              '[data-testid=facet-link]',
            ),
          )
            .find((a) => a.textContent?.trim() === SPECIAL)!
            .click(),
        open: async (m) => {
          await (await m.row()).clickCell(1);
          await m.answer();
          m.buttons()[0].click();
        },
      };
      for (const [name, gesture] of Object.entries(gestures)) {
        const m = await frame(1280);
        await gesture(m);
        await settle(m.fixture);
        expect(m.urls(), name).toEqual([URL]);
      }
    });

    it('S5.4.3: narrow', async () => {
      const m = await frame(1100);
      expect(m.panel()).toBeNull();
      await (await m.row()).clickCell(1);
      await settle(m.fixture);
      expect(m.urls()).toEqual([URL]);
    });

    it('S5.4.3: link kept', async () => {
      const m = await frame(1280);
      expect(shown(m.el).map((r) => [r.value, r.href])).toEqual([
        ['Jazz', '/genres/Jazz'],
        [SPECIAL, URL],
      ]);
    });
  });
});
