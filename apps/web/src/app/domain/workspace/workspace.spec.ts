import { Dialog } from '@angular/cdk/dialog';
import { CdkVirtualScrollViewport } from '@angular/cdk/scrolling';
import { TestbedHarnessEnvironment } from '@angular/cdk/testing/testbed';
import {
  HttpErrorResponse,
  HttpHeaders,
  provideHttpClient,
} from '@angular/common/http';
import {
  HttpTestingController,
  provideHttpClientTesting,
} from '@angular/common/http/testing';
import {
  ApplicationInitStatus,
  Component,
  EnvironmentProviders,
  Provider,
  signal,
} from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { provideRnfToasts, RnfToasts } from '@rn-forge/ng-tailwind';
import {
  CommandRegistry,
  Invalidation,
  provideCommandRegistry,
  provideRnForgeCoreConfig,
} from '@rn-forge/ng/core';
import {
  ColumnManagerHarness,
  GridHarness,
} from '@rn-forge/ng-tailwind/testing';
import { provideApiClient } from '../../core/api-client';
import { BULK_ADAPTERS } from '../bulk-edit/bulk';
import { BulkEdit } from '../bulk-edit/bulk-edit';
import { provideMediaDetails } from '../details/media-details';
import { MEDIA_ADAPTERS } from '../media/media';
import { MediaEditor } from '../media-editor/media-editor';
import { MediaEditorPanel } from '../media-editor/media-editor-panel';
import { Player } from '../player/player';
import { trackPlayerItem } from '../player/track-item';
import { fakeAdapters, fakeItems } from '../testing/fake-media-adapter';
import {
  createFakeMediaList,
  FakeMediaList,
  fakeMediaRows,
} from '../testing/fake-media-list';
import { COLUMN_SETS, ColumnSetName, defaultColumnState } from './columns';
import { ExactFilters, MediaListSource, MediaRow } from './media-list';
import { fromBeetsSort, toBeetsSort } from './sort';
import { StandardAction, Workspace, WorkspaceAction } from './workspace';

@Component({
  imports: [Workspace],
  template: `<app-workspace
    style="height: 300px"
    [source]="source"
    [columns]="columns"
    [baseQuery]="baseQuery"
    [bulkActions]="bulkActions"
    [hiddenActions]="hiddenActions"
    [requireQuery]="requireQuery"
    [exactFilters]="exactFilters"
    emptyText="No tracks" />`,
})
class Host {
  static setup: Partial<Host> = {};
  source: MediaListSource = createFakeMediaList();
  columns: ColumnSetName = 'library';
  baseQuery = '';
  bulkActions: WorkspaceAction[] = [];
  hiddenActions: StandardAction[] = [];
  requireQuery = false;
  exactFilters: readonly ('genre' | 'artist')[] = [];

  constructor() {
    Object.assign(this, Host.setup);
  }
}

@Component({
  imports: [Workspace],
  template: `<app-workspace
    style="height: 300px"
    columns="library"
    [source]="source"
    [exact]="exact()" />`,
})
class ExactHost {
  readonly calls: { pageToken: string | null; exact?: ExactFilters }[] = [];
  readonly exact = signal<ExactFilters>({ genre: 'Rock' });
  private readonly fake = createFakeMediaList({
    rows: fakeMediaRows('track', 3),
  });
  readonly source: MediaListSource = {
    kind: 'track',
    fetch: (pageToken, pageSize, query, sort, exact) => {
      this.calls.push({ pageToken, exact });
      return this.fake.fetch(pageToken, pageSize, query, sort);
    },
  };
}

async function settle(fixture: ComponentFixture<unknown>, rounds = 3) {
  for (let i = 0; i < rounds; i++) {
    fixture.detectChanges();
    await fixture.whenStable();
  }
}

async function mount(
  setup: Partial<Host>,
  url = '/library',
  providers: (Provider | EnvironmentProviders)[] = [],
): Promise<{
  fixture: ComponentFixture<unknown>;
  harness: RouterTestingHarness;
  grid: GridHarness;
}> {
  TestBed.configureTestingModule({
    providers: [
      provideRouter([{ path: 'library', component: Host }]),
      provideRnfToasts({ closeLabel: 'Dismiss' }),
      provideRnForgeCoreConfig({ appName: 'apollo' }),
      ...providers,
    ],
  });
  const harness = await RouterTestingHarness.create();
  Host.setup = setup;
  await harness.navigateByUrl(url, Host);
  await settle(harness.fixture);
  const grid = await TestbedHarnessEnvironment.harnessForFixture(
    harness.fixture,
    GridHarness,
  );
  return { fixture: harness.fixture, harness, grid };
}

describe('sort terms', () => {
  it('S4.2.1: url owns sort (terms)', () => {
    expect(toBeetsSort(fromBeetsSort('title+ year-'))).toBe('title+ year-');
    expect(fromBeetsSort('year')).toEqual([{ key: 'year', direction: 'asc' }]);
    expect(fromBeetsSort('bad! year- year+')).toEqual([
      { key: 'year', direction: 'desc' },
    ]);
    expect(fromBeetsSort(null)).toEqual([]);
    expect(toBeetsSort([])).toBe('');
  });
});

describe('workspace', () => {
  beforeEach(() => localStorage.clear());

  beforeAll(() => {
    HTMLElement.prototype.scrollTo ??= () => undefined;
  });

  const rowAt = async (grid: GridHarness, index: number) => {
    for (const row of await grid.getRows()) {
      if ((await row.getIndex()) === index) return row;
    }
    throw new Error(`row ${index} not rendered`);
  };
  const setWidth = (value: number) => {
    Object.defineProperty(window, 'innerWidth', {
      configurable: true,
      value,
    });
    window.dispatchEvent(new Event('resize'));
  };
  const button = (fixture: ComponentFixture<unknown>, text: string) =>
    Array.from<HTMLButtonElement>(
      (fixture.nativeElement as HTMLElement).querySelectorAll(
        'rnf-toolbar button',
      ),
    ).find((b) => b.textContent?.trim() === text);

  it('S5.1.6: exact', async () => {
    TestBed.configureTestingModule({
      providers: [
        provideRouter([]),
        provideRnfToasts({ closeLabel: 'Dismiss' }),
        provideRnForgeCoreConfig({ appName: 'apollo' }),
      ],
    });
    const fixture = TestBed.createComponent(ExactHost);
    await settle(fixture);
    const host = fixture.componentInstance;
    vi.spyOn(TestBed.inject(Player), 'play').mockImplementation(
      () => undefined,
    );
    expect(host.calls).toEqual([{ pageToken: null, exact: { genre: 'Rock' } }]);

    host.exact.set({ genre: 'Rock', artist: 'Ann' });
    await settle(fixture);
    expect(host.calls.slice(1)).toEqual([
      { pageToken: null, exact: { genre: 'Rock', artist: 'Ann' } },
    ]);

    host.exact.set({ genre: 'Rock', artist: 'Ann' });
    await settle(fixture);
    expect(host.calls).toHaveLength(2);

    host.exact.set({ artist: 'Ann' });
    await settle(fixture);
    expect(host.calls.slice(2)).toEqual([
      { pageToken: null, exact: { artist: 'Ann' } },
    ]);

    Array.from(
      (fixture.nativeElement as HTMLElement).querySelectorAll('button'),
    )
      .find((b) => b.textContent?.trim() === 'Play all')!
      .click();
    await settle(fixture);
    expect(host.calls.slice(3)).toEqual([
      { pageToken: null, exact: { artist: 'Ann' } },
    ]);
  });

  it('S4.9.2: follows focus', async () => {
    setWidth(1280);
    try {
      const rows = fakeMediaRows('track', 3);
      const items = rows.map((row) => ({
        ...fakeItems()[0],
        target: row.target,
        title: String(row.values['title']),
      }));
      const { fixture, grid } = await mount(
        { source: createFakeMediaList({ rows }) },
        '/library',
        [
          { provide: MEDIA_ADAPTERS, useValue: fakeAdapters({ items }) },
          provideMediaDetails(),
        ],
      );
      const play = vi
        .spyOn(TestBed.inject(Player), 'play')
        .mockImplementation(() => undefined);
      const el = fixture.nativeElement as HTMLElement;
      const panel = () => el.querySelector('app-details-panel')!;
      const loaded = async () => {
        await settle(fixture);
        await new Promise((r) => setTimeout(r, 200));
        await settle(fixture);
      };

      await (await rowAt(grid, 0)).click();
      await loaded();
      expect(panel().querySelector('h2')?.textContent?.trim()).toBe('Track 0');

      el.querySelector('[role=row][data-row-index="0"]')!.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }),
      );
      await loaded();
      expect(panel().querySelector('h2')?.textContent?.trim()).toBe('Track 1');

      Array.from(panel().querySelectorAll('button'))
        .find((b) => b.textContent?.trim() === 'Play')!
        .click();
      expect(play).toHaveBeenCalledWith([trackPlayerItem(rows[1])]);
    } finally {
      setWidth(1024);
    }
  });

  async function mountPanel(bulkActions: WorkspaceAction[]) {
    const rows = fakeMediaRows('track', 3);
    const items = rows.map((row) => ({
      ...fakeItems()[0],
      target: row.target,
      title: String(row.values['title']),
    }));
    const { fixture, grid } = await mount(
      { source: createFakeMediaList({ rows }), bulkActions },
      '/library',
      [
        { provide: MEDIA_ADAPTERS, useValue: fakeAdapters({ items }) },
        provideMediaDetails(),
        {
          provide: MediaEditor,
          useValue: { open: vi.fn(), current: () => null },
        },
      ],
    );
    const el = fixture.nativeElement as HTMLElement;
    const loaded = async () => {
      await settle(fixture);
      await new Promise((r) => setTimeout(r, 200));
      await settle(fixture);
    };
    const buttons = () =>
      Array.from(el.querySelectorAll('app-details-panel button'));
    const labels = () => buttons().map((b) => b.textContent?.trim());
    return { rows, grid, loaded, buttons, labels };
  }

  const itemAction = (
    id: string,
    extra: Partial<WorkspaceAction> = {},
  ): WorkspaceAction => ({
    id,
    label: id,
    capability: () => ({ available: true }),
    run: vi.fn(),
    ...extra,
  });

  it('S4.9.5: page actions', async () => {
    setWidth(1280);
    try {
      const run = vi.fn();
      const { rows, grid, loaded, buttons, labels } = await mountPanel([
        itemAction('delete', { variant: 'danger', panelLabel: 'Delete' }),
        itemAction('promote', {
          label: (n) => 'Promote ' + n,
          panelLabel: 'Promote',
          run,
        }),
        itemAction('other'),
      ]);
      await (await rowAt(grid, 0)).click();
      await (await rowAt(grid, 1)).toggleCheckbox();
      await (await rowAt(grid, 2)).toggleCheckbox();
      await loaded();
      expect(labels()).toEqual(['Play', 'Edit', 'Promote', 'Delete']);
      (buttons()[2] as HTMLButtonElement).click();
      expect(run).toHaveBeenCalledWith([rows[0].target], [rows[0]]);
    } finally {
      setWidth(1024);
    }
  });

  it('S4.9.5: none', async () => {
    setWidth(1280);
    try {
      const unnamed = itemAction('other');
      const first = await mountPanel([unnamed]);
      await (await rowAt(first.grid, 0)).click();
      await first.loaded();
      expect(first.labels()).toEqual(['Play', 'Edit']);

      TestBed.resetTestingModule();
      const second = await mountPanel([
        unnamed,
        itemAction('named', { panelLabel: 'Named' }),
      ]);
      await (await rowAt(second.grid, 0)).click();
      await second.loaded();
      expect(second.labels()).toEqual(['Play', 'Edit', 'Named']);
    } finally {
      setWidth(1024);
    }
  });

  describe('S4.2.5', () => {
    const tgt = (id: number) => ({ kind: 'track', id });
    const all = [tgt(1), tgt(2), tgt(3)];
    afterEach(() => setWidth(1024));

    const open = vi.fn();
    const mountAt = async (width: number) => {
      setWidth(width);
      open.mockReset().mockResolvedValue(undefined);
      const rows = fakeMediaRows('track', 3);
      const items = rows.map((row) => ({
        ...fakeItems()[0],
        target: row.target,
        title: String(row.values['title']),
      }));
      const mounted = await mount(
        { source: createFakeMediaList({ rows }) },
        '/library',
        [
          { provide: MEDIA_ADAPTERS, useValue: fakeAdapters({ items }) },
          provideMediaDetails(),
          { provide: MediaEditor, useValue: { open, current: () => null } },
        ],
      );
      const { fixture, grid } = mounted;
      const el = fixture.nativeElement as HTMLElement;
      const loaded = async () => {
        await settle(fixture);
        await new Promise((r) => setTimeout(r, 200));
        await settle(fixture);
      };
      const panel = () =>
        el.querySelector('app-details-panel h2')?.textContent?.trim();
      const selected = async () => {
        const found: number[] = [];
        for (const row of await grid.getRows()) {
          if (await row.isSelected()) found.push(await row.getIndex());
        }
        return found;
      };
      const key = (index: number, value: string) =>
        el
          .querySelector(`[role=row][data-row-index="${index}"]`)!
          .dispatchEvent(
            new KeyboardEvent('keydown', { key: value, bubbles: true }),
          );
      return { ...mounted, el, loaded, panel, selected, key };
    };

    it('S4.2.5: click shows', async () => {
      const { grid, loaded, panel, selected } = await mountAt(1280);
      await (await rowAt(grid, 0)).toggleCheckbox();
      await (await rowAt(grid, 1)).clickCell(0);
      await loaded();
      expect(panel()).toBe('Track 1');
      expect(await selected()).toEqual([0]);
      expect(open).not.toHaveBeenCalled();
    });

    it('S4.2.5: double-click opens', async () => {
      const { fixture, grid, key } = await mountAt(1280);
      await (await rowAt(grid, 1)).doubleClickCell(0);
      await settle(fixture);
      expect(open).toHaveBeenCalledExactlyOnceWith(tgt(2), all);

      open.mockClear();
      key(1, 'Enter');
      await settle(fixture);
      expect(open).toHaveBeenCalledExactlyOnceWith(tgt(2), all);
    });

    it('S4.2.5: narrow', async () => {
      const { fixture, grid } = await mountAt(1100);
      await (await rowAt(grid, 1)).clickCell(0);
      await settle(fixture);
      expect(open).toHaveBeenCalledExactlyOnceWith(tgt(2), all);
    });

    it('S4.2.5: checkbox selects', async () => {
      const { fixture, grid, el, loaded, panel, selected, key } =
        await mountAt(1280);
      await (await rowAt(grid, 0)).clickCell(0);
      await loaded();
      expect(panel()).toBe('Track 0');

      await (await rowAt(grid, 1)).clickCheckCell();
      await loaded();
      expect(await selected()).toEqual([1]);
      expect(panel()).toBe('Track 0');
      expect(open).not.toHaveBeenCalled();

      await (await rowAt(grid, 1)).clickCell(0);
      await loaded();
      expect(panel()).toBe('Track 1');

      await (await rowAt(grid, 2)).clickCheckCell();
      key(2, 'Tab');
      el.querySelector<HTMLElement>(
        '[role=columnheader] input[type=checkbox]',
      )!.click();
      await loaded();
      expect(await selected()).toEqual([0, 1, 2]);
      expect(panel()).toBe('Track 1');

      el.querySelector<HTMLElement>('[aria-label="Clear selection"]')!.click();
      await settle(fixture);
      expect(await selected()).toEqual([]);

      setWidth(1000);
      await settle(fixture);
      await (await rowAt(grid, 2)).clickCheckCell();
      await settle(fixture);
      expect(await selected()).toEqual([2]);
      expect(open).not.toHaveBeenCalled();
    });

    it('S4.2.5: modifiers', async () => {
      const { fixture, grid, selected, key } = await mountAt(1280);
      await (await rowAt(grid, 0)).clickCell(0);
      await settle(fixture);
      expect(await selected()).toEqual([]);

      await (await rowAt(grid, 0)).click({ meta: true });
      await settle(fixture);
      expect(await selected()).toEqual([0]);

      await (await rowAt(grid, 2)).click({ shift: true });
      await settle(fixture);
      expect(await selected()).toEqual([0, 1, 2]);

      key(2, ' ');
      await settle(fixture);
      expect(await selected()).toEqual([0, 1]);
      expect(open).not.toHaveBeenCalled();
    });
  });

  describe('S4.9.3', () => {
    afterEach(() => {
      TestBed.inject(Dialog).closeAll();
      setWidth(1024);
    });

    const mountAt = async () => {
      setWidth(1280);
      const rows = fakeMediaRows('track', 3);
      const items = rows.map((row) => ({
        ...fakeItems()[0],
        target: row.target,
        title: String(row.values['title']),
      }));
      const mounted = await mount(
        { source: createFakeMediaList({ rows }) },
        '/library',
        [
          provideCommandRegistry({}),
          { provide: MEDIA_ADAPTERS, useValue: fakeAdapters({ items }) },
          provideMediaDetails(),
          MediaEditor,
        ],
      );
      const { fixture } = mounted;
      const el = fixture.nativeElement as HTMLElement;
      const loaded = async () => {
        await settle(fixture);
        await new Promise((r) => setTimeout(r, 200));
        await settle(fixture);
      };
      const press = async (label: string) => {
        const found = [...document.body.querySelectorAll('button')].find(
          (b) => b.textContent?.trim() === label,
        );
        expect(found, `button ${label}`).toBeTruthy();
        found!.click();
        await loaded();
      };
      const focused = () =>
        [...el.querySelectorAll<HTMLElement>('.rnf-grid-row-focused')].map(
          (r) => Number(r.dataset['rowIndex']),
        );
      const panel = () =>
        el.querySelector('app-details-panel h2')?.textContent?.trim();
      return { ...mounted, loaded, press, focused, panel };
    };

    it('S4.9.3: refused move', async () => {
      const { grid, loaded, press, focused, panel } = await mountAt();
      await (await rowAt(grid, 0)).doubleClickCell(0);
      await loaded();
      await press('Next');
      expect(focused()).toEqual([1]);
      expect(panel()).toBe('Track 1');

      const editor = TestBed.inject(Dialog).openDialogs[0]
        .componentInstance as MediaEditorPanel;
      editor.dirty.set(true);
      await loaded();
      await press('Next');
      await press('Keep editing');
      expect(focused()).toEqual([1]);
      expect(panel()).toBe('Track 1');
    });

    it('S4.9.3: selection', async () => {
      const { grid, loaded, press, focused } = await mountAt();
      await (await rowAt(grid, 2)).toggleCheckbox();
      await (await rowAt(grid, 0)).doubleClickCell(0);
      await loaded();
      await press('Next');
      expect(focused()).toEqual([1]);
      const selected: number[] = [];
      for (const row of await grid.getRows()) {
        if (await row.isSelected()) selected.push(await row.getIndex());
      }
      expect(selected).toEqual([2]);
    });
  });

  it('S4.2.1: columns from set', async () => {
    const { grid } = await mount({
      source: createFakeMediaList({ rows: fakeMediaRows('track', 3) }),
    });
    expect(await grid.getHeaders()).toEqual([
      'Title',
      'Album',
      'Year',
      'Genre',
      'Length',
    ]);
    const rows = await grid.getRows();
    expect(await rows[0].getCellTexts()).toEqual([
      'Track 0 Artist 0',
      'Album 0',
      '2000',
      'Jazz, Bop',
      '3:00',
    ]);
  });

  it('S5.5.1: bitrate cell', async () => {
    const rows = fakeMediaRows('track', 1);
    rows[0] = { ...rows[0], values: { ...rows[0].values, bitrate: 320000 } };
    localStorage.setItem(
      'apollo.columns.library',
      JSON.stringify([{ id: 'bitrate', visible: true, width: '96px' }]),
    );
    const { grid } = await mount({ source: createFakeMediaList({ rows }) });
    expect(await grid.getHeaders()).toContain('Bitrate');
    expect(await (await grid.getRows())[0].getCellTexts()).toContain(
      '320 kbps',
    );
  });

  describe('old look', () => {
    afterEach(() => setWidth(1024));

    const headers = ['Title', 'Album', 'Year', 'Genre', 'Length'];
    const track = (id: number, values: MediaRow['values']): MediaRow => ({
      target: { kind: 'track', id },
      values,
    });

    it('S4.2.7: title cell', async () => {
      const rows = [
        track(1, { title: 'So What', artist: 'Miles', format: 'FLAC' }),
        track(2, { title: ' ', path: '/m/a/song.mp3', artist: 'Monk' }),
        track(3, { title: 'Bare', artist: ' ', format: null }),
      ];
      for (const columns of ['library', 'album'] as const) {
        TestBed.resetTestingModule();
        const { fixture } = await mount({
          source: createFakeMediaList({ rows }),
          columns,
        });
        const cell = (index: number) =>
          (fixture.nativeElement as HTMLElement).querySelector<HTMLElement>(
            `[role=row][data-row-index="${index}"] [data-testid=title-cell]`,
          )!;

        const full = cell(0).textContent!;
        expect(full.indexOf('So What')).toBeGreaterThanOrEqual(0);
        expect(full.indexOf('Miles')).toBeGreaterThan(full.indexOf('So What'));
        expect(full.indexOf('FLAC')).toBeGreaterThan(full.indexOf('Miles'));
        expect(
          cell(0).querySelector('rnf-status-badge')?.textContent?.trim(),
        ).toBe('FLAC');

        expect(cell(1).textContent).toContain('song.mp3');

        expect(cell(2).textContent?.trim()).toBe('Bare');
        expect(cell(2).querySelector('[data-testid=title-artist]')).toBeNull();
        expect(cell(2).querySelector('rnf-status-badge')).toBeNull();
      }
    });

    it('S4.2.7: defaults', async () => {
      const source = () =>
        createFakeMediaList({ rows: fakeMediaRows('track', 3) });
      const first = await mount({ source: source() });
      expect(await first.grid.getHeaders()).toEqual(headers);
      const manager = await TestbedHarnessEnvironment.loader(
        first.fixture,
      ).getHarness(ColumnManagerHarness);
      const listed = await manager.getColumns();
      expect(listed).toContainEqual({ name: 'Artist', visible: false });
      expect(listed).toContainEqual({ name: 'Format', visible: false });

      localStorage.setItem(
        'apollo.columns.library',
        JSON.stringify(
          defaultColumnState('library').map((c) =>
            c.id === 'artist' ? { ...c, visible: true } : c,
          ),
        ),
      );
      TestBed.resetTestingModule();
      const again = await mount({ source: source() });
      expect(await again.grid.getHeaders()).toEqual([...headers, 'Artist']);
    });

    it('S4.2.7: phone', async () => {
      const stored = JSON.stringify(
        defaultColumnState('library').map((c) =>
          c.id === 'artist' ? { ...c, visible: true } : c,
        ),
      );
      localStorage.setItem('apollo.columns.library', stored);
      setWidth(390);
      const { fixture, grid } = await mount({
        source: createFakeMediaList({ rows: fakeMediaRows('track', 3) }),
      });
      const manager = () =>
        (fixture.nativeElement as HTMLElement).querySelector(
          'rnf-grid-column-manager',
        );
      expect(await grid.getHeaders()).toEqual(['Title']);
      expect(manager()).toBeNull();
      expect(localStorage.getItem('apollo.columns.library')).toBe(stored);

      setWidth(1024);
      await settle(fixture);
      expect(await grid.getHeaders()).toEqual([...headers, 'Artist']);
      expect(manager()).not.toBeNull();
      expect(localStorage.getItem('apollo.columns.library')).toBe(stored);
    });
  });

  describe('S2.9.2', () => {
    const managerOf = (fixture: ComponentFixture<unknown>) =>
      TestbedHarnessEnvironment.loader(fixture).getHarness(
        ColumnManagerHarness,
      );

    it('S2.9.2: readable titles', async () => {
      const source = () =>
        createFakeMediaList({ rows: fakeMediaRows('track', 3) });
      const first = await mount({ source: source() });
      expect(await first.grid.getHeaders()).toEqual([
        'Title',
        'Album',
        'Year',
        'Genre',
        'Length',
      ]);
      expect(
        await (await managerOf(first.fixture)).getColumns(),
      ).toContainEqual({ name: 'Bitrate', visible: false });

      localStorage.setItem(
        'apollo.columns.library',
        JSON.stringify(
          defaultColumnState('library').map((c) =>
            c.id === 'bitrate' ? { ...c, visible: true } : c,
          ),
        ),
      );
      TestBed.resetTestingModule();
      const again = await mount({ source: source() });
      expect(await again.grid.getHeaders()).toContain('Bitrate');
    });

    it('S2.9.2: ellipsis', async () => {
      const rows = fakeMediaRows('track', 1);
      rows[0] = {
        ...rows[0],
        values: { ...rows[0].values, path: '/music/a/track.flac' },
      };
      localStorage.setItem(
        'apollo.columns.library',
        JSON.stringify(
          defaultColumnState('library').map((c) =>
            c.id === 'path' ? { ...c, visible: true } : c,
          ),
        ),
      );
      const { fixture } = await mount({
        source: createFakeMediaList({ rows }),
      });
      const el = fixture.nativeElement as HTMLElement;
      for (const value of [
        'Album 0',
        'Jazz, Bop',
        '/music/a/track.flac',
        'Track 0',
        'Artist 0',
      ]) {
        const cut = el.querySelector(`[role=row] [title="${value}"]`);
        expect(cut?.classList, value).toContain('truncate');
        expect(cut?.textContent?.trim()).toBe(value);
      }
      expect(
        el.querySelector('[title="/music/a/track.flac"]')?.classList,
      ).toContain('font-mono');
    });

    it('S2.9.2: thousands', async () => {
      const { fixture, grid } = await mount({
        source: createFakeMediaList({ rows: fakeMediaRows('track', 1234) }),
      });
      const el = fixture.nativeElement as HTMLElement;
      await grid.selectAllLoaded();
      await settle(fixture);
      Array.from(el.querySelectorAll('button'))
        .find((b) => b.textContent?.trim() === 'Select all 1234 matching')!
        .click();
      await settle(fixture);
      expect(el.querySelector('rnf-selection-chip')?.textContent).toContain(
        '1,234 selected',
      );
      expect(button(fixture, 'Edit 1,234')).toBeDefined();
      expect(button(fixture, 'Play 1,234')).toBeDefined();
    });

    it('S2.9.2: thousands (play all)', async () => {
      const { fixture } = await mount({
        source: createFakeMediaList({ rows: fakeMediaRows('track', 12338) }),
      });
      vi.spyOn(TestBed.inject(Player), 'play').mockImplementation(
        () => undefined,
      );
      const show = vi.spyOn(TestBed.inject(RnfToasts), 'show');
      Array.from(
        (fixture.nativeElement as HTMLElement).querySelectorAll('button'),
      )
        .find((b) => b.textContent?.trim() === 'Play all')!
        .click();
      await settle(fixture);
      expect(show).toHaveBeenCalledWith(
        expect.objectContaining({
          message: 'Playing the first 500 of 12,338',
        }),
      );
    });

    it('S2.9.2: one name', () => {
      const headers = Object.values(COLUMN_SETS).flatMap((set) =>
        set.map((c) => c.header),
      );
      for (const old of ['Time', 'Duration', 'Genres']) {
        expect(headers).not.toContain(old);
      }
    });

    it('S2.9.2: album artist once', async () => {
      const { fixture, grid } = await mount({
        source: createFakeMediaList({ rows: fakeMediaRows('track', 3) }),
        columns: 'album',
      });
      expect(await grid.getHeaders()).not.toContain('Artist');
      expect(await (await managerOf(fixture)).getColumns()).toContainEqual({
        name: 'Artist',
        visible: false,
      });
    });

    it('S2.9.2: format badge', async () => {
      const rows = fakeMediaRows('track', 1);
      rows[0] = { ...rows[0], values: { ...rows[0].values, format: 'FLAC' } };
      const { fixture } = await mount({
        source: createFakeMediaList({ rows }),
      });
      expect(
        (fixture.nativeElement as HTMLElement)
          .querySelector('[data-testid=title-cell] rnf-status-badge')
          ?.getAttribute('data-tone'),
      ).toBe('info');
    });
  });

  describe('S4.2.14', () => {
    afterEach(() => setWidth(1024));

    const KEY = 'apollo.columns.library';
    const formatStored = () =>
      JSON.stringify(
        defaultColumnState('library').map((c) =>
          c.id === 'format' ? { ...c, visible: true } : c,
        ),
      );
    const mountSet = async (columns: ColumnSetName = 'library') => {
      TestBed.resetTestingModule();
      const rows = fakeMediaRows('track', 1);
      rows[0] = { ...rows[0], values: { ...rows[0].values, format: 'FLAC' } };
      return mount({ source: createFakeMediaList({ rows }), columns });
    };
    const badge = (fixture: ComponentFixture<unknown>) =>
      (fixture.nativeElement as HTMLElement).querySelector(
        '[data-testid=title-cell] rnf-status-badge',
      );

    it('S4.2.14: column shown', async () => {
      const { fixture, grid } = await mountSet();
      expect(badge(fixture)).not.toBeNull();
      const manager =
        await TestbedHarnessEnvironment.loader(fixture).getHarness(
          ColumnManagerHarness,
        );
      await manager.toggle('Format');
      await settle(fixture);
      expect(badge(fixture)).toBeNull();
      expect(await grid.getHeaders()).toContain('Format');
      await manager.toggle('Format');
      await settle(fixture);
      expect(badge(fixture)).not.toBeNull();

      localStorage.clear();
      const errors = await mountSet('errors');
      expect(badge(errors.fixture)).toBeNull();
    });

    it('S4.2.14: no column', async () => {
      localStorage.setItem(KEY, formatStored());
      const library = await mountSet();
      expect(badge(library.fixture)).toBeNull();
      for (const columns of ['album', 'playlist'] as const) {
        const { fixture } = await mountSet(columns);
        expect(badge(fixture), columns).not.toBeNull();
      }
    });

    it('S4.2.14: phone', async () => {
      const stored = formatStored();
      localStorage.setItem(KEY, stored);
      const { fixture } = await mountSet();
      expect(badge(fixture)).toBeNull();

      setWidth(390);
      await settle(fixture);
      expect(badge(fixture)).not.toBeNull();
      expect(localStorage.getItem(KEY)).toBe(stored);
    });
  });

  describe('column manager', () => {
    const catalogue = [
      'Title',
      'Album',
      'Year',
      'Genre',
      'Bitrate',
      'Length',
      'Artist',
      'Format',
      'Album artist',
      'Composers',
      '#',
      'Disc',
      'Labels',
      'Language',
      'Path',
    ];
    const defaults = ['Title', 'Album', 'Year', 'Genre', 'Length'];

    async function mountLibrary() {
      const m = await mount({
        source: createFakeMediaList({ rows: fakeMediaRows('track', 3) }),
      });
      const manager = await TestbedHarnessEnvironment.loader(
        m.fixture,
      ).getHarness(ColumnManagerHarness);
      return { ...m, manager };
    }

    async function changeColumns() {
      const m = await mountLibrary();
      expect(await m.manager.getColumns()).toEqual(
        catalogue.map((name, i) => ({
          name,
          visible: i < 6 && name !== 'Bitrate',
        })),
      );
      await m.manager.toggle('Album');
      await settle(m.fixture);
      expect(await m.grid.getHeaders()).toEqual([
        'Title',
        'Year',
        'Genre',
        'Length',
      ]);
      await m.manager.moveUp('Genre');
      await settle(m.fixture);
      await m.manager.moveUp('Genre');
      await settle(m.fixture);
      expect(await m.grid.getHeaders()).toEqual([
        'Title',
        'Genre',
        'Year',
        'Length',
      ]);
    }

    it('S5.5.1: hide and reorder', changeColumns);

    it('S5.5.1: remembered', async () => {
      await changeColumns();
      const saved = JSON.parse(
        localStorage.getItem('apollo.columns.library')!,
      ) as { id: string; visible: boolean; width: string }[];
      expect(saved).toHaveLength(15);
      expect(saved.find((c) => c.id === 'album')?.visible).toBe(false);
      const ids = saved.map((c) => c.id);
      expect(ids.indexOf('genres')).toBeLessThan(ids.indexOf('year'));

      TestBed.resetTestingModule();
      const again = await mount({
        source: createFakeMediaList({ rows: fakeMediaRows('track', 3) }),
      });
      expect(await again.grid.getHeaders()).toEqual([
        'Title',
        'Genre',
        'Year',
        'Length',
      ]);

      TestBed.resetTestingModule();
      const inbox = await mount({
        source: createFakeMediaList({
          kind: 'inbox',
          rows: fakeMediaRows('inbox', 3),
        }),
        columns: 'inbox',
      });
      expect(await inbox.grid.getHeaders()).toEqual([
        'Artwork',
        'Title',
        'Album',
        'Tags',
        'Length',
      ]);
      expect(localStorage.getItem('apollo.columns.inbox')).toBeNull();
    });

    it('S5.5.2: resize', async () => {
      const m = await mountLibrary();
      const el = m.fixture.nativeElement as HTMLElement;
      const stored = () =>
        JSON.parse(localStorage.getItem('apollo.columns.library')!) as {
          id: string;
          visible: boolean;
          width: string;
        }[];
      el.querySelector<HTMLElement>(
        '[role=separator][data-column=year]',
      )!.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }),
      );
      await settle(m.fixture);
      expect(stored().find((c) => c.id === 'year')?.width).toBe('80px');
      await m.grid.resizeColumn('year', 120);
      await settle(m.fixture);
      const saved = stored();
      expect(saved.find((c) => c.id === 'year')?.width).toBe('120px');
      for (const d of defaultColumnState('library')) {
        if (d.id !== 'year') {
          expect(saved.find((c) => c.id === d.id)?.width).toBe(d.width);
        }
      }

      TestBed.resetTestingModule();
      const again = await mount({
        source: createFakeMediaList({ rows: fakeMediaRows('track', 3) }),
      });
      const handle = (again.fixture.nativeElement as HTMLElement).querySelector(
        '[role=separator][data-column=year]',
      );
      expect(handle?.getAttribute('aria-valuenow')).toBe('120');
    });

    it('S5.5.2: title fixed', async () => {
      const m = await mountLibrary();
      expect(await m.manager.isHideable('Title')).toBe(false);
      expect(await m.manager.isHideable('Artist')).toBe(true);

      TestBed.resetTestingModule();
      localStorage.setItem(
        'apollo.columns.inbox',
        JSON.stringify([{ id: 'title', visible: false, width: '1fr' }]),
      );
      const inbox = await mount({
        source: createFakeMediaList({
          kind: 'inbox',
          rows: fakeMediaRows('inbox', 3),
        }),
        columns: 'inbox',
      });
      const manager = await TestbedHarnessEnvironment.loader(
        inbox.fixture,
      ).getHarness(ColumnManagerHarness);
      expect(await manager.isHideable('Title')).toBe(false);
      expect(await inbox.grid.getHeaders()).toContain('Title');
    });

    it('S5.5.2: reset', async () => {
      const m = await mountLibrary();
      await m.manager.toggle('Album');
      await settle(m.fixture);
      await m.manager.moveUp('Year');
      await settle(m.fixture);
      await m.manager.toggle('Path');
      await settle(m.fixture);
      await m.grid.resizeColumn('genres', 200);
      await settle(m.fixture);
      await m.manager.reset();
      await settle(m.fixture);
      expect(await m.grid.getHeaders()).toEqual(defaults);
      expect(await m.manager.getColumns()).toEqual(
        catalogue.map((name, i) => ({
          name,
          visible: i < 6 && name !== 'Bitrate',
        })),
      );
      expect(
        JSON.parse(localStorage.getItem('apollo.columns.library')!),
      ).toEqual(defaultColumnState('library'));
    });

    it('S5.5.1: corrupt storage', async () => {
      const corrupt = [
        'not json',
        JSON.stringify([{ id: 'zzz', visible: true, width: '1fr' }]),
        JSON.stringify({ a: 1 }),
      ];
      for (const value of corrupt) {
        localStorage.clear();
        localStorage.setItem('apollo.columns.library', value);
        TestBed.resetTestingModule();
        const { grid } = await mount({
          source: createFakeMediaList({ rows: fakeMediaRows('track', 3) }),
        });
        expect(await grid.getHeaders()).toEqual(defaults);
      }
      localStorage.setItem(
        'apollo.columns.library',
        JSON.stringify([{ id: 'year', visible: false, width: '72px' }]),
      );
      TestBed.resetTestingModule();
      const { grid } = await mount({
        source: createFakeMediaList({ rows: fakeMediaRows('track', 3) }),
      });
      expect(await grid.getHeaders()).toEqual([
        'Title',
        'Album',
        'Genre',
        'Length',
      ]);
    });
  });

  it('S4.2.1: columns from set (inbox, missing)', async () => {
    const rows = fakeMediaRows('inbox', 3);
    const { grid } = await mount({
      source: createFakeMediaList({ kind: 'inbox', rows }),
      columns: 'inbox',
    });
    expect(await grid.getHeaders()).toEqual([
      'Artwork',
      'Title',
      'Album',
      'Tags',
      'Length',
    ]);
    const cells = await (await grid.getRows())[0].getCellTexts();
    expect(cells[1]).toContain('File 0');
    expect(cells.slice(2)).toEqual(['Album 0', '—', '—']);
  });

  it('S4.2.1: columns from set (null value)', async () => {
    const rows = fakeMediaRows('track', 1);
    rows[0] = { ...rows[0], values: { ...rows[0].values, year: null } };
    const { grid } = await mount({
      source: createFakeMediaList({ rows }),
    });
    expect((await (await grid.getRows())[0].getCellTexts())[2]).toBe('—');
  });

  it('S4.2.1: url owns sort', async () => {
    const source = createFakeMediaList();
    const { fixture, grid } = await mount({ source }, '/library?sort=title-');
    expect(source.calls[0].sort).toBe('title-');
    expect(await grid.getSort('Title')).toBe('descending');

    await grid.sortBy('Album');
    await settle(fixture);
    expect(decodeURIComponent(TestBed.inject(Router).url)).toContain(
      'sort=album+',
    );
    const last = source.calls[source.calls.length - 1];
    expect(last.sort).toBe('album+');
    expect(last.pageToken).toBeNull();
  });

  it('S4.2.1: base query', async () => {
    const source = createFakeMediaList();
    const { harness, fixture } = await mount(
      { source, baseQuery: 'album_id:7' },
      '/library?q=miles',
    );
    expect(source.calls.length).toBe(1);
    expect(source.calls[0].query).toBe('album_id:7 miles');

    await harness.navigateByUrl('/library?q=davis');
    await settle(fixture);
    const last = source.calls[source.calls.length - 1];
    expect(source.calls.length).toBe(2);
    expect(last.pageToken).toBeNull();
    expect(last.query).toBe('album_id:7 davis');
  });

  it('S4.2.1: base query (none)', async () => {
    const source = createFakeMediaList();
    await mount({ source });
    expect(source.calls[0].query).toBe('');
  });

  it('S4.2.1: empty state', async () => {
    const { fixture } = await mount({
      source: createFakeMediaList({ rows: [] }),
    });
    const el: HTMLElement = fixture.nativeElement;
    expect(
      el.querySelector('[data-testid=workspace-empty]')?.textContent?.trim(),
    ).toBe('No tracks');
  });

  it('S4.2.1: error state', async () => {
    const error = new HttpErrorResponse({
      status: 503,
      statusText: 'Service Unavailable',
      error: { title: 'Unavailable', detail: 'Index is rebuilding' },
      headers: new HttpHeaders({ 'Content-Type': 'application/problem+json' }),
    });
    const { fixture } = await mount({ source: createFakeMediaList({ error }) });
    const el: HTMLElement = fixture.nativeElement;
    expect(
      el.querySelector('[data-testid=workspace-error]')?.textContent?.trim(),
    ).toBe('Index is rebuilding');
    expect(el.querySelector('[data-testid=workspace-empty]')).toBeNull();
  });

  it('S4.2.1: pages on scroll', async () => {
    const source: FakeMediaList = createFakeMediaList({
      rows: fakeMediaRows('track', 250),
    });
    const { fixture, grid } = await mount({ source });
    expect(source.calls.map((c) => c.pageToken)).toEqual([null]);
    expect(source.calls.every((c) => c.pageSize === 100)).toBe(true);

    const viewport: CdkVirtualScrollViewport = fixture.debugElement.query(
      (d) => d.nativeElement.localName === 'cdk-virtual-scroll-viewport',
    ).componentInstance;
    for (let round = 0; round < 5; round++) {
      const before = source.calls.length;
      const n = Number(await grid.getAriaRowCount());
      viewport.setRenderedRange({ start: Math.max(n - 10, 0), end: n + 1 });
      await settle(fixture);
      if (source.calls.length === before) break;
    }
    expect(source.calls.map((c) => c.pageToken)).toEqual([null, '100', '200']);
  });

  describe('refresh', () => {
    const invalidate = async (
      fixture: ComponentFixture<unknown>,
      key: string,
    ) => {
      TestBed.inject(Invalidation).invalidate(key);
      await settle(fixture);
    };
    const firstCell = async (grid: GridHarness) =>
      (await (await grid.getRows())[0].getCellTexts())[0];
    const toolbar = (fixture: ComponentFixture<unknown>) =>
      (fixture.nativeElement as HTMLElement).querySelector('rnf-toolbar')
        ?.textContent;

    it('S5.1.4: job refresh (workspace)', async () => {
      const rows = fakeMediaRows('track', 3);
      const source = createFakeMediaList({ rows });
      const { fixture, grid } = await mount({ source });
      expect(source.calls).toHaveLength(1);
      rows[0] = { ...rows[0], values: { ...rows[0].values, title: 'New' } };

      await invalidate(fixture, 'albums');
      expect(source.calls).toHaveLength(1);

      await invalidate(fixture, 'tracks');
      expect(source.calls).toHaveLength(2);
      expect(await firstCell(grid)).toBe('New Artist 0');
    });

    it('S5.1.4: place kept', async () => {
      const rows = fakeMediaRows('track', 250);
      const source = createFakeMediaList({ rows });
      const url = '/library?q=miles&sort=title-';
      const { fixture, grid } = await mount({ source }, url);
      await (await rowAt(grid, 0)).toggleCheckbox();
      await (await rowAt(grid, 2)).toggleCheckbox();
      await settle(fixture);
      expect(toolbar(fixture)).toContain('2 selected');

      const viewport: CdkVirtualScrollViewport = fixture.debugElement.query(
        (d) => d.nativeElement.localName === 'cdk-virtual-scroll-viewport',
      ).componentInstance;
      for (let round = 0; round < 5; round++) {
        const before = source.calls.length;
        const n = Number(await grid.getAriaRowCount());
        viewport.setRenderedRange({ start: Math.max(n - 10, 0), end: n + 1 });
        await settle(fixture);
        if (source.calls.length === before) break;
      }
      expect(source.calls).toHaveLength(3);

      rows.splice(2, 1);
      await invalidate(fixture, 'tracks');
      const refresh = source.calls.slice(3);
      expect(refresh).toEqual([
        { pageToken: null, pageSize: 500, query: 'miles', sort: 'title-' },
      ]);
      expect(Number(await grid.getAriaRowCount())).toBe(250);
      expect(decodeURIComponent(TestBed.inject(Router).url)).toBe(url);
      expect(toolbar(fixture)).toContain('1 selected');
    });

    it('S5.1.4: place kept (more pages)', async () => {
      const rows = fakeMediaRows('track', 250);
      const source = createFakeMediaList({ rows });
      const { fixture, grid } = await mount({ source });
      await (await rowAt(grid, 0)).toggleCheckbox();
      await settle(fixture);

      rows.splice(0, 1);
      await invalidate(fixture, 'tracks');
      expect(source.calls.slice(1)).toEqual([
        { pageToken: null, pageSize: 100, query: '', sort: '' },
      ]);
      expect(toolbar(fixture)).toContain('1 selected');
    });

    it('S5.1.4: job refresh (inbox)', async () => {
      const source = createFakeMediaList({
        kind: 'inbox',
        rows: fakeMediaRows('inbox', 3),
      });
      const { fixture } = await mount({ source, columns: 'inbox' });
      await invalidate(fixture, 'tracks');
      expect(source.calls).toHaveLength(1);
      await invalidate(fixture, 'inbox');
      expect(source.calls).toHaveLength(2);
    });
  });

  describe('selection', () => {
    const tgt = (id: number) => ({ kind: 'track', id });
    it('S4.2.2: bulk actions', async () => {
      const open = vi.fn().mockResolvedValue(null);
      const run = vi.fn();
      const { fixture, grid } = await mount(
        {
          source: createFakeMediaList({ rows: fakeMediaRows('track', 5) }),
          bulkActions: [
            {
              id: 'promote',
              label: 'Promote',
              capability: () => ({ available: true }),
              run,
            },
          ],
        },
        '/library',
        [
          { provide: BULK_ADAPTERS, useValue: { track: {}, inbox: {} } },
          { provide: BulkEdit, useValue: { open } },
        ],
      );
      const el: HTMLElement = fixture.nativeElement;
      expect(el.querySelector('rnf-toolbar')).toBeNull();

      await (await rowAt(grid, 0)).toggleCheckbox();
      await (await rowAt(grid, 2)).click({ shift: true });
      await settle(fixture);
      expect(el.querySelector('rnf-toolbar')?.textContent).toContain(
        '3 selected',
      );
      expect(button(fixture, 'Edit 3')?.getAttribute('aria-disabled')).not.toBe(
        'true',
      );
      expect(
        button(fixture, 'Promote')?.getAttribute('aria-disabled'),
      ).not.toBe('true');
      const expected = expect.arrayContaining([tgt(1), tgt(2), tgt(3)]);

      button(fixture, 'Edit 3')?.click();
      await settle(fixture);
      expect(open).toHaveBeenCalledTimes(1);
      expect(open.mock.calls[0][0]).toHaveLength(3);
      expect(open.mock.calls[0][0]).toEqual(expected);

      button(fixture, 'Promote')?.click();
      await settle(fixture);
      expect(run).toHaveBeenCalledTimes(1);
      expect(run.mock.calls[0][0]).toHaveLength(3);
      expect(run.mock.calls[0][0]).toEqual(expected);

      el.querySelector<HTMLElement>('[aria-label="Clear selection"]')?.click();
      await settle(fixture);
      expect(el.querySelector('rnf-toolbar')).toBeNull();
      expect(button(fixture, 'Promote')).toBeUndefined();
      expect(el.textContent).not.toContain('Edit ');
      expect(el.textContent).not.toContain('Promote');
    });

    it('S4.2.2: capability', async () => {
      const run = vi.fn();
      const { fixture, grid } = await mount({
        source: createFakeMediaList({ rows: fakeMediaRows('track', 3) }),
        bulkActions: [
          {
            id: 'promote',
            label: 'Promote',
            capability: () => ({ available: false, reason: 'Not here' }),
            run,
          },
        ],
      });
      await (await rowAt(grid, 0)).toggleCheckbox();
      await settle(fixture);
      const edit = button(fixture, 'Edit 1');
      const promote = button(fixture, 'Promote');
      expect(edit?.getAttribute('aria-disabled')).toBe('true');
      expect(promote?.getAttribute('aria-disabled')).toBe('true');
      promote?.click();
      expect(run).not.toHaveBeenCalled();
      expect(edit?.hasAttribute('title')).toBe(false);
      expect(promote?.hasAttribute('title')).toBe(false);
      expect((fixture.nativeElement as HTMLElement).textContent).not.toContain(
        'Not here',
      );
    });

    it('S6.2.3: capability', async () => {
      const open = vi.fn();
      const adapter = {
        capability: signal({ available: false, reason: 'Sync is active' }),
      };
      const { fixture, grid } = await mount(
        {
          source: createFakeMediaList({ rows: fakeMediaRows('track', 3) }),
        },
        '/library',
        [
          {
            provide: BULK_ADAPTERS,
            useValue: { track: adapter, inbox: adapter },
          },
          { provide: BulkEdit, useValue: { open } },
        ],
      );
      await (await rowAt(grid, 0)).toggleCheckbox();
      await settle(fixture);
      const edit = button(fixture, 'Edit 1') as HTMLButtonElement;
      expect(edit.getAttribute('aria-disabled')).toBe('true');
      edit.focus();
      const ids = (edit.getAttribute('aria-describedby') ?? '').split(' ');
      expect(
        ids.some(
          (id) => document.getElementById(id)?.textContent === 'Sync is active',
        ),
      ).toBe(true);
      edit.click();
      expect(open).not.toHaveBeenCalled();
    });

    it('S4.2.3: reason', async () => {
      const run = vi.fn();
      const { fixture, grid } = await mount({
        source: createFakeMediaList({ rows: fakeMediaRows('track', 3) }),
        bulkActions: [
          {
            id: 'promote',
            label: 'Promote',
            capability: () => ({ available: false, reason: 'Not here' }),
            run,
          },
        ],
      });
      await (await rowAt(grid, 0)).toggleCheckbox();
      await settle(fixture);
      const promote = button(fixture, 'Promote') as HTMLButtonElement;
      expect(promote.getAttribute('aria-disabled')).toBe('true');
      expect(promote.hasAttribute('disabled')).toBe(false);
      promote.focus();
      expect(document.activeElement).toBe(promote);
      const ids = (promote.getAttribute('aria-describedby') ?? '').split(' ');
      expect(
        ids.some(
          (id) => document.getElementById(id)?.textContent === 'Not here',
        ),
      ).toBe(true);
      promote.click();
      await settle(fixture);
      expect(run).not.toHaveBeenCalled();
    });

    it('S5.6.3: rows in grid order', async () => {
      const run = vi.fn();
      const rows = fakeMediaRows('track', 3);
      const { fixture, grid } = await mount({
        source: createFakeMediaList({ rows }),
        bulkActions: [
          {
            id: 'queue',
            label: (n) => `Queue ${n}`,
            capability: () => ({ available: true }),
            run,
          },
        ],
      });
      await (await rowAt(grid, 2)).toggleCheckbox();
      await (await rowAt(grid, 0)).toggleCheckbox();
      await settle(fixture);
      button(fixture, 'Queue 2')?.click();
      await settle(fixture);
      expect(run).toHaveBeenCalledTimes(1);
      expect(run.mock.calls[0][1]).toEqual([rows[0], rows[2]]);
    });

    const actions = (fixture: ComponentFixture<unknown>) =>
      Array.from<HTMLButtonElement>(
        (fixture.nativeElement as HTMLElement).querySelectorAll(
          'rnf-toolbar button[rnfButton]',
        ),
      ).map((b) => b.textContent?.trim());
    const playAllButton = (fixture: ComponentFixture<unknown>) =>
      Array.from<HTMLButtonElement>(
        (fixture.nativeElement as HTMLElement).querySelectorAll('button'),
      ).find((b) => b.textContent?.trim() === 'Play all');
    const selectTwo = async (
      fixture: ComponentFixture<unknown>,
      grid: GridHarness,
    ) => {
      await (await rowAt(grid, 2)).toggleCheckbox();
      await (await rowAt(grid, 0)).toggleCheckbox();
      await settle(fixture);
    };

    it('S4.2.10: play selection', async () => {
      const rows = fakeMediaRows('track', 3);
      const { fixture, grid } = await mount({
        source: createFakeMediaList({ rows }),
        bulkActions: [
          {
            id: 'promote',
            label: 'Promote',
            capability: () => ({ available: true }),
            run: vi.fn(),
          },
        ],
      });
      const play = vi
        .spyOn(TestBed.inject(Player), 'play')
        .mockImplementation(() => undefined);
      await selectTwo(fixture, grid);
      expect(actions(fixture)).toEqual([
        'Edit 2',
        'Play 2',
        'Add to playlist',
        'Promote',
      ]);
      button(fixture, 'Play 2')?.click();
      await settle(fixture);
      expect(play).toHaveBeenCalledTimes(1);
      expect(play).toHaveBeenCalledWith(
        [rows[0], rows[2]].map(trackPlayerItem),
      );
    });

    it('S4.2.10: hidden actions', async () => {
      const cases: [StandardAction[], boolean, string[]][] = [
        [['play', 'play-all'], false, ['Edit 1', 'Add to playlist']],
        [['edit'], true, ['Play 1', 'Add to playlist']],
      ];
      for (const [hiddenActions, playAll, expected] of cases) {
        TestBed.resetTestingModule();
        const { fixture, grid } = await mount({
          source: createFakeMediaList({ rows: fakeMediaRows('track', 3) }),
          hiddenActions,
        });
        expect(!!playAllButton(fixture)).toBe(playAll);
        await (await rowAt(grid, 1)).toggleCheckbox();
        await settle(fixture);
        expect(actions(fixture)).toEqual(expected);
      }
    });

    it('S4.2.10: inbox', async () => {
      const { fixture, grid } = await mount({
        source: createFakeMediaList({ kind: 'inbox' }),
        columns: 'inbox',
      });
      await (await rowAt(grid, 1)).toggleCheckbox();
      await settle(fixture);
      expect(actions(fixture)).toEqual(['Edit 1', 'Play 1']);
    });

    it('S4.2.2: row opens editor', async () => {
      const open = vi.fn().mockResolvedValue(undefined);
      const { fixture, grid } = await mount(
        { source: createFakeMediaList({ rows: fakeMediaRows('track', 3) }) },
        '/library',
        [{ provide: MediaEditor, useValue: { open, current: () => null } }],
      );
      await (await rowAt(grid, 1)).toggleCheckbox();
      await settle(fixture);
      (fixture.nativeElement as HTMLElement)
        .querySelector('[role=row][data-row-index="1"]')
        ?.dispatchEvent(
          new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }),
        );
      await settle(fixture);
      expect(open).toHaveBeenCalledTimes(1);
      expect(open).toHaveBeenCalledWith(tgt(2), [tgt(1), tgt(2), tgt(3)]);
    });
  });

  describe('list bar', () => {
    const bar = (fixture: ComponentFixture<unknown>) =>
      (fixture.nativeElement as HTMLElement).querySelector<HTMLElement>(
        '[data-testid=workspace-bar]',
      )!;
    const startOf = (fixture: ComponentFixture<unknown>) =>
      bar(fixture).querySelector<HTMLElement>(
        '[data-testid=workspace-bar-start]',
      )!;

    const countText = (fixture: ComponentFixture<unknown>) =>
      startOf(fixture)
        .querySelector('[data-testid=workspace-count]')
        ?.textContent?.trim();

    function expectNoCount(fixture: ComponentFixture<unknown>) {
      expect(bar(fixture)).toBeTruthy();
      expect(startOf(fixture).textContent?.trim()).toBe('');
      expect(
        bar(fixture).querySelector('rnf-grid-column-manager'),
      ).toBeTruthy();
    }

    it('S4.2.6: one bar', async () => {
      const { fixture } = await mount({
        source: createFakeMediaList({ rows: fakeMediaRows('track', 7) }),
      });
      const el: HTMLElement = fixture.nativeElement;
      expect(bar(fixture)).toBeTruthy();
      expect(countText(fixture)).toBe('7 matches');
      expect(
        bar(fixture).querySelector('rnf-grid-column-manager'),
      ).toBeTruthy();
      const queryBar = el.querySelector('form[role=search]')!.parentElement!;
      expect(
        queryBar.querySelector('[data-testid=workspace-count]'),
      ).toBeNull();
      expect(queryBar.querySelector('rnf-grid-column-manager')).toBeNull();
      expect(
        bar(fixture).compareDocumentPosition(el.querySelector('rnf-grid')!) &
          Node.DOCUMENT_POSITION_FOLLOWING,
      ).toBeTruthy();
    });

    it('S4.2.6: selection swaps', async () => {
      const { fixture, grid } = await mount({
        source: createFakeMediaList({ rows: fakeMediaRows('track', 5) }),
        bulkActions: [
          {
            id: 'promote',
            label: 'Promote',
            capability: () => ({ available: true }),
            run: vi.fn(),
          },
        ],
      });
      const before = bar(fixture);
      expect(before).toBeTruthy();

      await (await rowAt(grid, 0)).toggleCheckbox();
      await settle(fixture);
      const start = startOf(fixture);
      expect(start.textContent).toContain('1 selected');
      expect(start.textContent).toContain('Edit 1');
      expect(start.textContent).toContain('Promote');
      expect(start.querySelector('[data-testid=workspace-count]')).toBeNull();
      expect(
        bar(fixture).querySelector('rnf-grid-column-manager'),
      ).toBeTruthy();
      expect(bar(fixture)).toBe(before);

      bar(fixture)
        .querySelector<HTMLElement>('[aria-label="Clear selection"]')!
        .click();
      await settle(fixture);
      expect(countText(fixture)).toBe('5 matches');
    });

    it('S4.2.6: no count', async () => {
      const pending: MediaListSource = {
        kind: 'track',
        fetch: () => new Promise(() => undefined),
      };
      expectNoCount((await mount({ source: pending })).fixture);

      TestBed.resetTestingModule();
      const failed = createFakeMediaList({ error: new Error('down') });
      expectNoCount((await mount({ source: failed })).fixture);

      TestBed.resetTestingModule();
      expectNoCount((await mount({ requireQuery: true })).fixture);
    });

    it('S4.2.6: no count (failed reload)', async () => {
      const ok = createFakeMediaList({ rows: fakeMediaRows('track', 7) });
      let calls = 0;
      const source: MediaListSource = {
        kind: 'track',
        fetch: (...args) =>
          calls++ === 0 ? ok.fetch(...args) : Promise.reject(new Error('down')),
      };
      const { fixture, grid } = await mount({ source });
      expect(bar(fixture)).toBeTruthy();
      expect(countText(fixture)).toBe('7 matches');

      await grid.sortBy('Album');
      await settle(fixture);
      expect(calls).toBe(2);
      expectNoCount(fixture);
    });
  });

  describe('compact search', () => {
    afterEach(() => {
      setWidth(1024);
    });

    const root = (fixture: ComponentFixture<unknown>) =>
      fixture.nativeElement as HTMLElement;
    const form = (fixture: ComponentFixture<unknown>) =>
      root(fixture).querySelector<HTMLFormElement>('form[role=search]')!;
    const bar = (fixture: ComponentFixture<unknown>) =>
      root(fixture).querySelector<HTMLElement>('[data-testid=workspace-bar]')!;
    const find = (within: HTMLElement, text: string) =>
      Array.from(within.querySelectorAll('button')).find(
        (b) => b.textContent?.trim() === text,
      );
    const playAll = (fixture: ComponentFixture<unknown>) =>
      find(bar(fixture), 'Play all');
    const spyPlay = () =>
      vi
        .spyOn(TestBed.inject(Player), 'play')
        .mockImplementation(() => undefined);
    const toasts = () =>
      TestBed.inject(RnfToasts)
        .toasts()
        .map((t) => t.options);

    it('S4.2.8: search row', async () => {
      const { fixture } = await mount({}, '/library?q=miles');
      const field = form(fixture).querySelector('rnf-field')!;
      expect(field.querySelector('.rnf-field-label')?.textContent?.trim()).toBe(
        'Query',
      );
      expect(field.classList).toContain('[&>.rnf-field-label]:sr-only');
      expect(field.classList).toContain('max-w-[480px]');
      expect(
        find(form(fixture), 'Search')!.getAttribute('data-variant'),
      ).not.toBe('primary');
    });

    it('S4.2.8: search row (phone)', async () => {
      setWidth(390);
      const { fixture } = await mount({}, '/library?q=miles');
      const field = form(fixture).querySelector('rnf-field')!;
      expect(field.classList).toContain('basis-full');
      expect(field.classList).not.toContain('max-w-[480px]');
    });

    it('S4.2.13: no copy link', async () => {
      for (const kind of ['track', 'inbox'] as const) {
        for (const width of [390, 1024, 1440]) {
          TestBed.resetTestingModule();
          setWidth(width);
          const { fixture } = await mount(
            { source: createFakeMediaList({ kind }) },
            '/library?q=miles',
            [provideMediaDetails()],
          );
          expect(find(root(fixture), 'Copy link')).toBeUndefined();
        }
      }
    });

    it('S4.2.13: phone bar', async () => {
      setWidth(390);
      const { fixture, grid } = await mount({
        source: createFakeMediaList({ rows: fakeMediaRows('track', 5) }),
      });
      await (await rowAt(grid, 0)).toggleCheckbox();
      await (await rowAt(grid, 1)).toggleCheckbox();
      await settle(fixture);
      expect(
        Array.from(bar(fixture).querySelectorAll('button')).map(
          (b) => b.getAttribute('aria-label') ?? b.textContent?.trim(),
        ),
      ).toEqual(['Clear selection', 'Edit 2', 'Play 2', 'Add to playlist']);
    });

    it('S4.2.13: url restores', async () => {
      const source = createFakeMediaList();
      const { fixture } = await mount(
        { source },
        `/library?q=${encodeURIComponent("love genres:'Jazz'")}&sort=year-`,
      );
      const last = source.calls[source.calls.length - 1];
      expect(last.query).toBe("love genres:'Jazz'");
      expect(last.sort).toBe('year-');
      expect(
        form(fixture).querySelector<HTMLInputElement>('input[type=search]')!
          .value,
      ).toBe("love genres:'Jazz'");
    });

    const sortButton = (within: HTMLElement) => find(within, 'Sort');
    const sortItems = () =>
      Array.from(
        document.body.querySelectorAll<HTMLButtonElement>(
          'rnf-menu [role=menuitemradio]',
        ),
      );
    const openSort = async (fixture: ComponentFixture<unknown>) => {
      sortButton(form(fixture))!.click();
      await settle(fixture);
    };
    const chooseSort = async (
      fixture: ComponentFixture<unknown>,
      label: string,
    ) => {
      await openSort(fixture);
      sortItems()
        .find((i) => i.textContent?.trim() === label)!
        .click();
      await settle(fixture);
    };
    const checkedSorts = () =>
      sortItems()
        .filter((i) => i.getAttribute('aria-checked') === 'true')
        .map((i) => i.textContent?.trim());

    it('S4.2.11: menu (workspace)', async () => {
      setWidth(390);
      const { fixture } = await mount({}, '/library?q=miles');
      const labels = () =>
        Array.from(form(fixture).querySelectorAll('button')).map((b) =>
          b.textContent?.trim(),
        );
      expect(labels()).toEqual(['Filters', 'Search', 'Sort', 'Clear']);
      for (const width of [820, 1024]) {
        setWidth(width);
        await settle(fixture);
        expect(sortButton(form(fixture))).toBeUndefined();
      }
    });

    it('S4.2.11: url', async () => {
      setWidth(390);
      const source = createFakeMediaList({
        rows: fakeMediaRows('track', 3),
      });
      const { fixture, harness } = await mount({ source });
      const url = () => decodeURIComponent(TestBed.inject(Router).url);
      const last = () => source.calls[source.calls.length - 1];

      await chooseSort(fixture, 'Newest first');
      expect(url()).toContain('sort=year-');
      expect(last().sort).toBe('year-');
      expect(last().pageToken).toBeNull();

      await chooseSort(fixture, 'Default order');
      expect(url()).not.toContain('sort=');
      expect(last().sort).toBe('');

      await harness.navigateByUrl('/library?sort=year-');
      await settle(fixture);
      await openSort(fixture);
      expect(checkedSorts()).toEqual(['Newest first']);
    });

    it('S4.2.11: other sort', async () => {
      setWidth(390);
      const source = createFakeMediaList({
        rows: fakeMediaRows('track', 3),
      });
      const { fixture } = await mount({ source }, '/library?sort=bitrate-');
      expect(source.calls[0].sort).toBe('bitrate-');
      await openSort(fixture);
      expect(sortItems().length).toBeGreaterThan(0);
      expect(checkedSorts()).toEqual([]);
    });

    it('S4.2.11: count fits', async () => {
      setWidth(390);
      const source = createFakeMediaList({
        rows: fakeMediaRows('track', 12338),
      });
      const { fixture } = await mount({ source });
      const count = () =>
        root(fixture).querySelector<HTMLElement>(
          '[data-testid=workspace-count]',
        )!;
      expect(
        count().querySelector('[aria-hidden=true]')?.textContent?.trim(),
      ).toBe('12,338');
      expect(count().querySelector('.sr-only')?.textContent?.trim()).toBe(
        '12,338 matches',
      );

      setWidth(1024);
      await settle(fixture);
      expect(count().textContent?.trim()).toBe('12,338 matches');
    });

    it('S4.2.8: play all', async () => {
      const rows = fakeMediaRows('track', 250);
      const source = createFakeMediaList({ rows });
      const { fixture } = await mount(
        { source },
        '/library?q=miles&sort=title-',
      );
      const play = spyPlay();
      expect(source.calls.length).toBe(1);

      playAll(fixture)!.click();
      await settle(fixture);

      expect(source.calls.slice(1)).toEqual([
        { pageToken: null, pageSize: 500, query: 'miles', sort: 'title-' },
      ]);
      expect(play).toHaveBeenCalledTimes(1);
      expect(play.mock.calls[0][0]).toEqual(rows.map(trackPlayerItem));
      expect(toasts()).toEqual([]);
    });

    it('S4.2.8: play all (over the limit)', async () => {
      const { fixture } = await mount({
        source: createFakeMediaList({ rows: fakeMediaRows('track', 620) }),
      });
      const play = spyPlay();

      playAll(fixture)!.click();
      await settle(fixture);

      expect(play.mock.calls[0][0]).toHaveLength(500);
      expect(toasts()).toEqual([
        expect.objectContaining({
          message: 'Playing the first 500 of 620',
          tone: 'info',
        }),
      ]);
    });

    it('S4.2.8: play all (failure)', async () => {
      const ok = createFakeMediaList();
      let calls = 0;
      const source: MediaListSource = {
        kind: 'track',
        fetch: (...args) =>
          calls++ === 0 ? ok.fetch(...args) : Promise.reject(new Error('down')),
      };
      const { fixture } = await mount({ source });
      const play = spyPlay();

      playAll(fixture)!.click();
      await settle(fixture);

      expect(calls).toBe(2);
      expect(play).not.toHaveBeenCalled();
      expect(toasts()).toEqual([expect.objectContaining({ tone: 'danger' })]);
    });

    it('S4.2.8: play all disabled', async () => {
      const { fixture } = await mount({
        source: createFakeMediaList({ rows: [] }),
      });
      expect(playAll(fixture)!.disabled).toBe(true);

      TestBed.resetTestingModule();
      const inbox = await mount({
        source: createFakeMediaList({ kind: 'inbox' }),
        columns: 'inbox',
      });
      expect(bar(inbox.fixture).textContent).toContain('3 matches');
      expect(playAll(inbox.fixture)!.disabled).toBe(false);
    });

    it('S4.2.8: selection', async () => {
      const { fixture, grid } = await mount({});
      expect(playAll(fixture)).toBeTruthy();

      await (await rowAt(grid, 0)).toggleCheckbox();
      await settle(fixture);
      expect(playAll(fixture)).toBeUndefined();

      bar(fixture)
        .querySelector<HTMLElement>('[aria-label="Clear selection"]')!
        .click();
      await settle(fixture);
      expect(playAll(fixture)).toBeTruthy();
    });
  });

  describe('query bar', () => {
    const problem = new HttpErrorResponse({
      status: 422,
      statusText: 'Unprocessable Entity',
      url: 'http://x/v1/tracks',
      error: {
        type: '/problems/invalid-query',
        title: 'Invalid query',
        detail: 'Unclosed quote',
      },
      headers: new HttpHeaders({ 'Content-Type': 'application/problem+json' }),
    });
    const box = (el: HTMLElement) =>
      el.querySelector('input[type=search]') as HTMLInputElement;
    const type = (el: HTMLElement, text: string) => {
      const input = box(el);
      input.value = text;
      input.dispatchEvent(new Event('input'));
    };
    const button = (el: HTMLElement, text: string) =>
      Array.from(el.querySelectorAll('form[role=search] button')).find(
        (b) => b.textContent?.trim() === text,
      ) as HTMLButtonElement | undefined;
    const url = () => decodeURIComponent(TestBed.inject(Router).url);

    it('S4.2.4: submits to url', async () => {
      const source = createFakeMediaList();
      const { fixture } = await mount({ source, baseQuery: 'album_id:7' });
      const el: HTMLElement = fixture.nativeElement;
      type(el, 'genres:Jazz');
      await settle(fixture);
      button(el, 'Search')!.click();
      await settle(fixture);
      expect(url()).toContain('q=genres:Jazz');
      const last = source.calls[source.calls.length - 1];
      expect(last.query).toBe('album_id:7 genres:Jazz');
      expect(last.pageToken).toBeNull();

      type(el, 'year:2000');
      await settle(fixture);
      el.querySelector('form[role=search]')!.dispatchEvent(
        new Event('submit', { cancelable: true }),
      );
      await settle(fixture);
      expect(url()).toContain('q=year:2000');

      TestBed.resetTestingModule();
      const again = await mount({}, '/library?q=miles');
      expect(box(again.fixture.nativeElement).value).toBe('miles');
    });

    it('S4.2.4: clear', async () => {
      const { fixture } = await mount({}, '/library?q=miles');
      const el: HTMLElement = fixture.nativeElement;
      const clear = button(el, 'Clear');
      expect(clear).toBeTruthy();
      clear!.click();
      await settle(fixture);
      expect(url()).not.toContain('q=');
      expect(box(el).value).toBe('');
      expect(button(el, 'Clear')).toBeUndefined();

      TestBed.resetTestingModule();
      const plain = await mount({}, '/library');
      expect(button(plain.fixture.nativeElement, 'Clear')).toBeUndefined();
    });

    it('S4.2.4: count', async () => {
      const { fixture } = await mount({
        source: createFakeMediaList({ rows: fakeMediaRows('track', 7) }),
      });
      const el: HTMLElement = fixture.nativeElement;
      expect(
        el.querySelector('[data-testid=workspace-count]')?.textContent?.trim(),
      ).toBe('7 matches');
    });

    it('S4.2.4: placeholder', async () => {
      const { fixture } = await mount({ baseQuery: '' });
      expect(box(fixture.nativeElement).placeholder).toBe(
        'Search the library…',
      );
      TestBed.resetTestingModule();
      const scoped = await mount({ baseQuery: 'album_id:7' });
      expect(box(scoped.fixture.nativeElement).placeholder).toBe(
        'Search within this view…',
      );
    });

    it('S4.2.4: invalid query', async () => {
      const { fixture } = await mount({
        source: createFakeMediaList({ error: problem }),
      });
      const el: HTMLElement = fixture.nativeElement;
      expect(el.querySelector('[data-testid=workspace-error]')).toBeNull();
      expect(
        el.querySelector('rnf-field p.rnf-field-error')?.textContent,
      ).toContain('Unclosed quote');
      expect(box(el).getAttribute('aria-invalid')).toBe('true');
    });

    it('S4.2.4: require query', async () => {
      const source = createFakeMediaList();
      const { fixture } = await mount({ source, requireQuery: true });
      const el: HTMLElement = fixture.nativeElement;
      expect(source.calls.length).toBe(0);
      expect(
        el.querySelector('[data-testid=workspace-empty]')?.textContent?.trim(),
      ).toBe('Nothing searched yet');

      TestBed.resetTestingModule();
      const second = createFakeMediaList();
      const again = await mount(
        { source: second, requireQuery: true },
        '/library?q=miles',
      );
      expect(second.calls.length).toBe(1);
      expect(second.calls[0].query).toBe('miles');
      expect(
        again.fixture.nativeElement.querySelector(
          '[data-testid=workspace-empty]',
        ),
      ).toBeNull();
    });
  });

  describe('filters', () => {
    afterEach(async () => {
      TestBed.inject(Dialog).closeAll();
      setWidth(1024);
    });

    const root = (fixture: ComponentFixture<unknown>) =>
      fixture.nativeElement as HTMLElement;
    const bar = (fixture: ComponentFixture<unknown>) =>
      root(fixture).querySelector<HTMLElement>('[data-testid=workspace-bar]')!;
    const form = (fixture: ComponentFixture<unknown>) =>
      root(fixture).querySelector<HTMLFormElement>('form[role=search]')!;
    const findFilters = (within: HTMLElement) =>
      Array.from(within.querySelectorAll('button')).find((b) =>
        b.textContent?.trim().startsWith('Filters'),
      );
    const filtersButton = (fixture: ComponentFixture<unknown>) =>
      findFilters(form(fixture));
    const dialog = () =>
      document.body.querySelector<HTMLElement>('[role=dialog]');
    const labels = () =>
      Array.from(dialog()!.querySelectorAll('.rnf-field-label')).map((l) =>
        l.textContent?.trim(),
      );
    const input = (label: string) => {
      const field = Array.from(dialog()!.querySelectorAll('rnf-field')).find(
        (f) =>
          f.querySelector('.rnf-field-label')?.textContent?.trim() === label,
      )!;
      return field.querySelector('input')!;
    };
    const values = () =>
      ['Title', 'Artist', 'Album', 'Album artist', 'Genre', 'Year'].map(
        (label) => input(label).value,
      );
    const q = () =>
      TestBed.inject(Router).parseUrl(TestBed.inject(Router).url).queryParams[
        'q'
      ] as string | undefined;
    const box = (fixture: ComponentFixture<unknown>) =>
      root(fixture).querySelector<HTMLInputElement>('input[type=search]')!;

    async function open(fixture: ComponentFixture<unknown>) {
      filtersButton(fixture)!.click();
      await settle(fixture);
    }
    async function type(
      fixture: ComponentFixture<unknown>,
      label: string,
      value: string,
    ) {
      const el = input(label);
      el.value = value;
      el.dispatchEvent(new Event('input'));
      await settle(fixture);
    }
    async function press(
      fixture: ComponentFixture<unknown>,
      text: 'Apply' | 'Cancel' | 'Clear filters',
    ) {
      Array.from(dialog()!.querySelectorAll('button'))
        .find((b) => b.textContent?.trim() === text)!
        .click();
      await settle(fixture);
    }

    it('S5.3.7: one search box', async () => {
      const { fixture } = await mount({});
      expect(form(fixture).closest('app-search-box')).not.toBeNull();
    });

    it('S12.5.7: one form', async () => {
      const { fixture } = await mount({});
      expect(form(fixture).closest('app-search-box')).not.toBeNull();
      await open(fixture);
      expect(dialog()!.querySelector('app-filter-form')).not.toBeNull();
    });

    it('S4.2.9: opens', async () => {
      const { fixture, grid } = await mount({});
      await open(fixture);
      expect(dialog()!.getAttribute('aria-label')).toBe('Filters');
      expect(labels()).toEqual([
        'Title',
        'Artist',
        'Album',
        'Album artist',
        'Genre',
        'Year',
      ]);
      expect((await grid.getRows()).length).toBe(3);
    });

    it('S4.2.9: writes q', async () => {
      const source = createFakeMediaList();
      const { fixture } = await mount({ source });
      await open(fixture);
      await type(fixture, 'Genre', 'Jazz');
      await press(fixture, 'Apply');
      expect(dialog()).toBeNull();
      expect(q()).toBe("genres:'Jazz'");
      expect(box(fixture).value).toBe("genres:'Jazz'");
      expect(source.calls[source.calls.length - 1].query).toBe("genres:'Jazz'");

      await open(fixture);
      await type(fixture, 'Title', "it's 1:2");
      await press(fixture, 'Apply');
      await open(fixture);
      expect(input('Title').value).toBe("it's 1:2");

      await type(fixture, 'Year', '1959');
      dialog()!
        .querySelector('form')!
        .dispatchEvent(new Event('submit', { cancelable: true }));
      await settle(fixture);
      expect(dialog()).toBeNull();
      expect(q()).toBe(`genres:'Jazz' title:"it's 1:2" year:'1959'`);
    });

    it('S4.2.9: reads q', async () => {
      const { fixture } = await mount(
        {},
        "/library?q=love genres:'Jazz' ^comp:1",
      );
      await open(fixture);
      expect(values()).toEqual(['', '', '', '', 'Jazz', '']);
      await type(fixture, 'Year', '1959');
      await press(fixture, 'Apply');
      expect(q()).toBe("love genres:'Jazz' ^comp:1 year:'1959'");
    });

    it('S4.2.9: count', async () => {
      const { fixture } = await mount(
        {},
        "/library?q=love genres:'Jazz' ^comp:1",
      );
      expect(filtersButton(fixture)?.textContent?.trim()).toBe('Filters (1)');
      await open(fixture);
      await press(fixture, 'Clear filters');
      expect(q()).toBe('love ^comp:1');
      expect(filtersButton(fixture)?.textContent?.trim()).toBe('Filters');
    });

    it('S4.2.9: cancel', async () => {
      const { fixture } = await mount({}, '/library?q=love');
      await open(fixture);
      await type(fixture, 'Genre', 'Jazz');
      await press(fixture, 'Cancel');
      expect(dialog()).toBeNull();
      expect(q()).toBe('love');

      await open(fixture);
      await type(fixture, 'Genre', 'Jazz');
      document.body.dispatchEvent(
        new KeyboardEvent('keydown', {
          key: 'Escape',
          keyCode: 27,
          bubbles: true,
        }),
      );
      await settle(fixture);
      expect(dialog()).toBeNull();
      expect(q()).toBe('love');
    });

    it('S4.2.9: cannot filter', async () => {
      const { fixture } = await mount({}, '/library?q=a , b');
      const button = filtersButton(fixture)!;
      expect(button.getAttribute('aria-disabled')).toBe('true');
      button.focus();
      const ids = (button.getAttribute('aria-describedby') ?? '').split(' ');
      expect(
        ids.some(
          (id) =>
            document.getElementById(id)?.textContent ===
            'The query has an OR or an open quote',
        ),
      ).toBe(true);
      button.click();
      await settle(fixture);
      expect(dialog()).toBeNull();

      TestBed.resetTestingModule();
      const inbox = await mount({
        source: createFakeMediaList({ kind: 'inbox' }),
        columns: 'inbox',
      });
      expect(filtersButton(inbox.fixture)?.textContent?.trim()).toBe('Filters');
    });

    const chips = (fixture: ComponentFixture<unknown>) =>
      root(fixture).querySelector<HTMLElement>('[data-testid=workspace-chips]');
    const escape = async (fixture: ComponentFixture<unknown>) => {
      document.body.dispatchEvent(
        new KeyboardEvent('keydown', {
          key: 'Escape',
          keyCode: 27,
          bubbles: true,
        }),
      );
      await settle(fixture);
    };

    it('S4.2.12: button', async () => {
      const { fixture } = await mount({});
      expect(filtersButton(fixture)?.textContent?.trim()).toBe('Filters');
      expect(findFilters(bar(fixture))).toBeUndefined();

      TestBed.resetTestingModule();
      const two = await mount({}, "/library?q=genres:'Jazz' year:1959");
      expect(filtersButton(two.fixture)?.textContent?.trim()).toBe(
        'Filters (2)',
      );

      TestBed.resetTestingModule();
      const inbox = await mount({
        source: createFakeMediaList({ kind: 'inbox' }),
        columns: 'inbox',
      });
      expect(filtersButton(inbox.fixture)?.textContent?.trim()).toBe('Filters');
      expect(findFilters(bar(inbox.fixture))).toBeUndefined();
    });

    it('S4.2.12: opens', async () => {
      for (const width of [1024, 390]) {
        TestBed.resetTestingModule();
        setWidth(width);
        const { fixture, grid } = await mount({});
        const before = (await grid.getRows()).length;
        await open(fixture);
        const modal = document.body.querySelector('rnf-modal');
        if (width === 390) {
          expect(dialog()!.contains(modal)).toBe(true);
          expect(modal!.classList).toContain('[--rnf-drawer-width:100vw]');
          expect(modal!.querySelector('h2')?.textContent?.trim()).toBe(
            'Filters',
          );
        } else {
          expect(modal).toBeNull();
          expect(dialog()!.getAttribute('aria-label')).toBe('Filters');
        }
        expect(labels()).toHaveLength(6);
        expect((await grid.getRows()).length).toBe(before);
        TestBed.inject(Dialog).closeAll();
      }
    });

    it('S4.2.12: writes q', async () => {
      const { fixture } = await mount({});
      box(fixture).value = 'love';
      box(fixture).dispatchEvent(new Event('input'));
      await settle(fixture);
      await open(fixture);
      await type(fixture, 'Genre', 'Jazz');
      await press(fixture, 'Apply');
      expect(q()).toBe("love genres:'Jazz'");
      expect(box(fixture).value).toBe("love genres:'Jazz'");
      expect(dialog()).toBeNull();
    });

    it('S4.2.12: dismiss', async () => {
      for (const width of [1024, 390]) {
        TestBed.resetTestingModule();
        setWidth(width);
        const { fixture } = await mount({}, '/library?q=love');
        filtersButton(fixture)!.focus();
        await open(fixture);
        await type(fixture, 'Genre', 'Jazz');
        await escape(fixture);
        expect(dialog()).toBeNull();
        expect(q()).toBe('love');
        expect(document.activeElement).toBe(filtersButton(fixture));

        if (width === 1024) {
          await open(fixture);
          await type(fixture, 'Genre', 'Jazz');
          const outside = root(fixture).querySelector<HTMLElement>(
            '[data-testid=workspace-bar]',
          )!;
          outside.dispatchEvent(new Event('pointerdown', { bubbles: true }));
          outside.click();
          await settle(fixture);
          expect(dialog()).toBeNull();
          expect(q()).toBe('love');
        }
      }
    });

    it('S4.2.12: chips', async () => {
      const { fixture } = await mount(
        {},
        "/library?q=love genres:'Jazz' year:1959",
      );
      const texts = () =>
        Array.from(chips(fixture)!.querySelectorAll('rnf-selection-chip')).map(
          (c) => c.textContent?.trim(),
        );
      expect(texts()).toHaveLength(2);
      expect(texts()[0]).toContain('Genre contains Jazz');
      expect(texts()[1]).toContain('Year is 1959');

      chips(fixture)!
        .querySelector<HTMLElement>(
          '[aria-label="Remove Genre contains Jazz"]',
        )!
        .click();
      await settle(fixture);
      expect(q()).toBe('love year:1959');
      expect(texts()).toHaveLength(1);

      chips(fixture)!
        .querySelector<HTMLElement>('[aria-label="Remove Year is 1959"]')!
        .click();
      await settle(fixture);
      expect(q()).toBe('love');
      expect(chips(fixture)).toBeNull();
    });

    it('S4.2.12: cannot filter', async () => {
      for (const width of [1024, 390]) {
        TestBed.resetTestingModule();
        setWidth(width);
        const { fixture } = await mount({}, '/library?q=a , b');
        const button = filtersButton(fixture)!;
        expect(button.getAttribute('aria-disabled')).toBe('true');
        button.focus();
        const ids = (button.getAttribute('aria-describedby') ?? '').split(' ');
        expect(
          ids.some(
            (id) =>
              document.getElementById(id)?.textContent ===
              'The query has an OR or an open quote',
          ),
        ).toBe(true);
        button.click();
        await settle(fixture);
        expect(dialog()).toBeNull();
        expect(chips(fixture)).toBeNull();
      }
    });

    it('S4.2.12: clear filters', async () => {
      const { fixture } = await mount({}, "/library?q=love genres:'Jazz'");
      await open(fixture);
      await press(fixture, 'Clear filters');
      expect(q()).toBe('love');
      expect(box(fixture).value).toBe('love');
      expect(dialog()).toBeNull();
    });

    it('S5.1.8: elsewhere (workspace)', async () => {
      const fake = createFakeMediaList();
      const sent: (ExactFilters | undefined)[] = [];
      const source: MediaListSource = {
        kind: 'track',
        fetch: (pageToken, pageSize, query, sort, exact) => {
          sent.push(exact);
          return fake.fetch(pageToken, pageSize, query, sort);
        },
      };
      const { fixture } = await mount({ source }, '/library?genre=Rock');
      expect(sent).toEqual([{}]);
      expect(chips(fixture)).toBeNull();
    });

    const listsBoth = { exactFilters: ['genre', 'artist'] as const };
    const chipTexts = (fixture: ComponentFixture<unknown>) =>
      Array.from(
        chips(fixture)?.querySelectorAll('rnf-selection-chip') ?? [],
      ).map((c) => c.textContent?.trim());
    const params = () =>
      TestBed.inject(Router).parseUrl(TestBed.inject(Router).url).queryParams;
    const remove = async (
      fixture: ComponentFixture<unknown>,
      label: string,
    ) => {
      chips(fixture)!
        .querySelector<HTMLElement>(`[aria-label="Remove ${label}"]`)!
        .click();
      await settle(fixture);
    };

    it('S5.1.8: exact (url)', async () => {
      for (const width of [1024, 390]) {
        TestBed.resetTestingModule();
        setWidth(width);
        const source = createFakeMediaList();
        const { fixture } = await mount(
          { ...listsBoth, source },
          "/library?q=love genres:'Ja'",
          [provideHttpClient(), provideHttpClientTesting(), provideApiClient()],
        );
        await TestBed.inject(ApplicationInitStatus).donePromise;
        const http = TestBed.inject(HttpTestingController);
        await open(fixture);
        const genre = input('Genre');
        genre.dispatchEvent(new Event('focusin', { bubbles: true }));
        genre.value = 'Ro';
        genre.dispatchEvent(new Event('input', { bubbles: true }));
        await settle(fixture);
        await new Promise((r) => setTimeout(r, 250));
        http
          .expectOne((r) => r.url.startsWith('/v1/facets/genres'))
          .flush({
            field: 'genres',
            values: [{ value: 'Rock', count: 1 }],
            truncated: false,
          });
        await settle(fixture);
        document.body.querySelector<HTMLElement>('[role=option]')!.click();
        await settle(fixture);
        const before = source.calls.length;
        await press(fixture, 'Apply');
        expect(dialog()).toBeNull();
        expect(params()).toEqual({ q: 'love', genre: 'Rock' });
        expect(source.calls.slice(before).map((c) => c.query)).toEqual([
          'love',
        ]);
      }
    });

    const suggest = async (
      fixture: ComponentFixture<unknown>,
      label: string,
      text: string,
    ) => {
      const field = input(label);
      field.dispatchEvent(new Event('focusin', { bubbles: true }));
      field.value = text;
      field.dispatchEvent(new Event('input', { bubbles: true }));
      await settle(fixture);
      await new Promise((r) => setTimeout(r, 250));
    };

    it('S4.2.15: suggestions', async () => {
      const { fixture } = await mount({}, '/library', [
        provideHttpClient(),
        provideHttpClientTesting(),
        provideApiClient(),
      ]);
      await TestBed.inject(ApplicationInitStatus).donePromise;
      const http = TestBed.inject(HttpTestingController);
      await open(fixture);
      await suggest(fixture, 'Genre', 'ro');
      http.expectOne((r) => r.url.startsWith('/v1/facets/genres'));
    });

    it('S4.2.15: contains', async () => {
      for (const width of [1024, 390]) {
        TestBed.resetTestingModule();
        setWidth(width);
        const { fixture } = await mount({}, '/library', [
          provideHttpClient(),
          provideHttpClientTesting(),
          provideApiClient(),
        ]);
        await TestBed.inject(ApplicationInitStatus).donePromise;
        const http = TestBed.inject(HttpTestingController);
        await open(fixture);
        for (const [label, facet, value] of [
          ['Genre', 'genres', 'Rock'],
          ['Album artist', 'albumartist', 'Ann'],
        ]) {
          await suggest(fixture, label, value.slice(0, 2));
          http
            .expectOne((r) => r.url.startsWith(`/v1/facets/${facet}`))
            .flush({
              field: facet,
              values: [{ value, count: 1 }],
              truncated: false,
            });
          await settle(fixture);
          Array.from(
            document.body.querySelectorAll<HTMLElement>('[role=option]'),
          )
            .find((o) => o.textContent?.trim() === value)!
            .click();
          await settle(fixture);
        }
        await press(fixture, 'Apply');
        expect(params()).toEqual({ q: "albumartist:'Ann' genres:'Rock'" });
        expect(chipTexts(fixture)).toEqual([
          expect.stringContaining('Album artist contains Ann'),
          expect.stringContaining('Genre contains Rock'),
        ]);
      }
    });

    it('S5.1.8: chips', async () => {
      const url = "/library?genre=Rock&artist=X&q=genres:'Ja'";
      const { fixture } = await mount(listsBoth, url);
      expect(chipTexts(fixture)).toEqual([
        expect.stringContaining('Album artist: X'),
        expect.stringContaining('Genre: Rock'),
        expect.stringContaining('Genre contains Ja'),
      ]);
      expect(filtersButton(fixture)?.textContent?.trim()).toBe('Filters (3)');

      await remove(fixture, 'Genre: Rock');
      expect(params()).toEqual({ artist: 'X', q: "genres:'Ja'" });
      expect(chipTexts(fixture)).toHaveLength(2);

      await open(fixture);
      await press(fixture, 'Clear filters');
      expect(params()).toEqual({});
      expect(chips(fixture)).toBeNull();

      TestBed.resetTestingModule();
      const or = await mount(listsBoth, '/library?genre=Rock&q=a , b');
      expect(chipTexts(or.fixture)).toEqual([
        expect.stringContaining('Genre: Rock'),
      ]);
    });
  });

  describe('S13.1.3', () => {
    afterEach(() => TestBed.inject(Dialog).closeAll());

    const next = async (fixture: ComponentFixture<unknown>) => {
      await settle(fixture);
      await new Promise((r) => setTimeout(r));
      await settle(fixture);
    };
    const toolbarButton = (fixture: ComponentFixture<unknown>, text: string) =>
      Array.from<HTMLButtonElement>(
        (fixture.nativeElement as HTMLElement).querySelectorAll(
          'rnf-toolbar button',
        ),
      ).find((b) => b.textContent?.trim() === text);
    const dialogButton = (scope: string, text: string) =>
      [...document.body.querySelector(scope)!.querySelectorAll('button')].find(
        (b) => b.textContent?.trim() === text,
      )!;
    const select = async (
      fixture: ComponentFixture<unknown>,
      grid: GridHarness,
      ...indexes: number[]
    ) => {
      const rows = await grid.getRows();
      for (const index of indexes) await rows[index].toggleCheckbox();
      await settle(fixture);
    };
    const mountWithHttp = async (setup: Partial<Host>) => {
      const mounted = await mount(setup, '/library', [
        provideHttpClient(),
        provideHttpClientTesting(),
        provideApiClient(),
        provideCommandRegistry({}),
      ]);
      await TestBed.inject(ApplicationInitStatus).donePromise;
      return { ...mounted, http: TestBed.inject(HttpTestingController) };
    };
    const isList = (r: { method: string; url: string }) =>
      r.method === 'GET' && /\/v1\/playlists(\?|$)/.test(r.url);
    const listOf = (...kinds: ('static' | 'smart')[]) => ({
      items: kinds.map((kind, i) => ({
        id: `p${i + 1}`,
        name: `List ${i + 1}`,
        kind,
        trackCount: 0,
      })),
      nextPageToken: null,
      totalSize: kinds.length,
    });

    it('S13.1.3: add', async () => {
      const { fixture, grid, http } = await mountWithHttp({});
      await select(fixture, grid, 0, 2);
      toolbarButton(fixture, 'Add to playlist')!.click();
      await next(fixture);
      http.expectOne(isList).flush(listOf('smart', 'static', 'static'));
      await next(fixture);
      const dialog = 'app-add-to-playlist-dialog';
      const el = document.body.querySelector(dialog)!;
      expect(el.textContent).toContain('Add 2 tracks to a playlist');
      expect(
        [...el.querySelectorAll('option')].map((o) => o.textContent?.trim()),
      ).toEqual(['List 2', 'List 3']);
      dialogButton(dialog, 'Add').click();
      await next(fixture);

      const isAdd = { method: 'POST', url: '/v1/playlists/p2/tracks' };
      const preview = http.expectOne(isAdd);
      expect(preview.request.body).toEqual({ ids: [1, 3], dryRun: true });
      preview.flush({
        affected: 1,
        truncated: false,
        planToken: 'tok',
        refusals: [],
        items: [
          {
            id: 0,
            path: 'Playlist: List 2',
            before: { tracks: 0 },
            after: { tracks: 2 },
          },
        ],
      });
      await next(fixture);
      dialogButton('app-dry-run-dialog', 'Apply').click();
      await next(fixture);
      const apply = http.expectOne(isAdd);
      expect(apply.request.body).toEqual({
        ids: [1, 3],
        dryRun: false,
        planToken: 'tok',
      });
      apply.flush({ batchId: 'b1', playlistId: 'p2' });
      await next(fixture);
      http.verify();
    });

    it('S13.1.3: add (none to choose, inbox)', async () => {
      const { fixture, grid, http } = await mountWithHttp({});
      await select(fixture, grid, 0);
      toolbarButton(fixture, 'Add to playlist')!.click();
      await next(fixture);
      http.expectOne(isList).flush(listOf('smart'));
      await next(fixture);
      const dialog = 'app-add-to-playlist-dialog';
      expect(document.body.querySelector(dialog)!.textContent).toContain(
        'No manual playlists yet. Create one from Playlists first.',
      );
      expect(dialogButton(dialog, 'Add').disabled).toBe(true);
      TestBed.inject(Dialog).closeAll();

      TestBed.resetTestingModule();
      const inbox = await mount({
        source: createFakeMediaList({ kind: 'inbox' }),
        columns: 'inbox',
      });
      await select(inbox.fixture, inbox.grid, 1);
      expect(toolbarButton(inbox.fixture, 'Add to playlist')).toBeUndefined();
    });

    it('S13.1.3: commands', async () => {
      const { fixture, grid, http } = await mountWithHttp({});
      const registry = TestBed.inject(CommandRegistry);
      const command = () =>
        registry.commands().find((c) => c.id === 'add-selection-playlist')!;
      expect(command().label).toBe('Add selection to playlist');
      expect(command().enabled!()).toBe(false);
      await select(fixture, grid, 1);
      expect(command().enabled!()).toBe(true);
      registry.run('add-selection-playlist');
      await next(fixture);
      http.expectOne(isList).flush(listOf('static'));
      await next(fixture);
      expect(
        document.body.querySelector('app-add-to-playlist-dialog')!.textContent,
      ).toContain('Add 1 track to a playlist');
    });

    const saveButton = (fixture: ComponentFixture<unknown>) =>
      Array.from<HTMLButtonElement>(
        (fixture.nativeElement as HTMLElement).querySelectorAll(
          '[data-testid=workspace-bar] button',
        ),
      ).find((b) => b.textContent?.trim() === 'Save as playlist');
    const saveDialog = 'app-save-as-playlist-dialog';
    const dialogEl = () => document.body.querySelector(saveDialog)!;
    const radios = () => [
      ...dialogEl().querySelectorAll<HTMLInputElement>('input[type=radio]'),
    ];
    const nameIt = async (
      fixture: ComponentFixture<unknown>,
      value: string,
    ) => {
      const input = dialogEl().querySelector<HTMLInputElement>(
        'input:not([type=radio])',
      )!;
      input.value = value;
      input.dispatchEvent(new Event('input'));
      await next(fixture);
    };
    const isCreate = { method: 'POST', url: '/v1/playlists' };
    const planned = {
      affected: 1,
      truncated: false,
      planToken: 'tok',
      refusals: [],
      items: [
        {
          id: 0,
          path: 'Playlist: All',
          before: { name: null },
          after: { name: 'All' },
        },
      ],
    };
    const applyPlan = async (
      fixture: ComponentFixture<unknown>,
      http: HttpTestingController,
    ) => {
      dialogButton('app-dry-run-dialog', 'Apply').click();
      await next(fixture);
      http.expectOne(isCreate).flush({ batchId: 'b1', playlistId: 'p9' });
      await next(fixture);
    };

    it('S13.2.1: snapshot', async () => {
      const source = createFakeMediaList({
        rows: fakeMediaRows('track', 1200),
      });
      const { fixture, http } = await mountWithHttp({ source });
      const show = vi.spyOn(TestBed.inject(RnfToasts), 'show');
      const navigate = vi
        .spyOn(TestBed.inject(Router), 'navigate')
        .mockResolvedValue(true);
      saveButton(fixture)!.click();
      await next(fixture);
      expect(dialogEl().textContent).toContain(
        'Manual — a snapshot of the 1,200 tracks matching now',
      );
      expect(dialogButton(saveDialog, 'Create').disabled).toBe(true);
      await nameIt(fixture, ' All ');
      const loaded = source.calls.length;
      dialogButton(saveDialog, 'Create').click();
      await next(fixture);
      expect(
        source.calls.slice(loaded).map((c) => [c.pageToken, c.pageSize]),
      ).toEqual([
        [null, 500],
        ['500', 500],
        ['1000', 500],
      ]);
      const preview = http.expectOne(isCreate);
      expect(preview.request.body).toEqual({
        name: 'All',
        ids: Array.from({ length: 1200 }, (_, i) => i + 1),
        dryRun: true,
      });
      preview.flush(planned);
      await next(fixture);
      await applyPlan(fixture, http);
      const open = show.mock.calls
        .map(([toast]) => toast.action)
        .find((action) => action?.label === 'Open');
      open!.run();
      expect(navigate).toHaveBeenCalledWith(['/playlists', 'p9']);
      http.verify();
    });

    it('S13.2.1: smart', async () => {
      const library = { ...createFakeMediaList(), storesQuery: true };
      TestBed.resetTestingModule();
      const reason =
        'Only a search of the whole library can be kept as a query';
      const cases: [Partial<Host>, string][] = [
        [{ source: createFakeMediaList() }, '/library?q=genres%3AJazz'],
        [{ source: library }, '/library'],
        [
          { source: library, exactFilters: ['genre'] },
          '/library?q=genres%3AJazz&genre=Rock',
        ],
      ];
      for (const [setup, url] of cases) {
        TestBed.resetTestingModule();
        const { fixture } = await mount(setup, url);
        saveButton(fixture)!.click();
        await next(fixture);
        expect(radios()[1].disabled).toBe(true);
        expect(dialogEl().textContent).toContain(reason);
        TestBed.inject(Dialog).closeAll();
      }

      TestBed.resetTestingModule();
      const empty = await mount({
        source: createFakeMediaList({ rows: [] }),
      });
      expect(saveButton(empty.fixture)!.disabled).toBe(true);

      TestBed.resetTestingModule();
      const { fixture, http } = await mountWithHttp({ source: library });
      await TestBed.inject(Router).navigateByUrl('/library?q=genres%3AJazz');
      await next(fixture);
      const registry = TestBed.inject(CommandRegistry);
      const command = registry
        .commands()
        .find((c) => c.id === 'save-query-playlist')!;
      expect(command.label).toBe('Save query as playlist');
      expect(command.enabled!()).toBe(true);
      registry.run('save-query-playlist');
      await next(fixture);
      expect(dialogEl().textContent).toContain(
        'Smart — re-evaluates genres:Jazz each time it is opened',
      );
      expect(dialogEl().textContent).not.toContain(reason);
      radios()[1].click();
      await nameIt(fixture, 'Jazz');
      dialogButton(saveDialog, 'Create').click();
      await next(fixture);
      const preview = http.expectOne(isCreate);
      expect(preview.request.body).toEqual({
        name: 'Jazz',
        kind: 'smart',
        query: 'genres:Jazz',
        dryRun: true,
      });
      preview.flush(planned);
      await next(fixture);
      await applyPlan(fixture, http);
      http.verify();
    });
  });
});
