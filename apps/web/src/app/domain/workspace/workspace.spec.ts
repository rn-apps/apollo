import { CdkVirtualScrollViewport } from '@angular/cdk/scrolling';
import { TestbedHarnessEnvironment } from '@angular/cdk/testing/testbed';
import { HttpErrorResponse, HttpHeaders } from '@angular/common/http';
import { Component, Provider } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { GridHarness } from '@rn-forge/ng-tailwind/testing';
import { BULK_ADAPTERS } from '../bulk-edit/bulk';
import { BulkEdit } from '../bulk-edit/bulk-edit';
import { MediaEditor } from '../media-editor/media-editor';
import {
  createFakeMediaList,
  FakeMediaList,
  fakeMediaRows,
} from '../testing/fake-media-list';
import { ColumnSetName } from './columns';
import { MediaListSource } from './media-list';
import { fromBeetsSort, toBeetsSort } from './sort';
import { Workspace, WorkspaceAction } from './workspace';

@Component({
  imports: [Workspace],
  template: `<app-workspace
    style="height: 300px"
    [source]="source"
    [columns]="columns"
    [baseQuery]="baseQuery"
    [bulkActions]="bulkActions"
    emptyText="No tracks" />`,
})
class Host {
  static setup: Partial<Host> = {};
  source: MediaListSource = createFakeMediaList();
  columns: ColumnSetName = 'library';
  baseQuery = '';
  bulkActions: WorkspaceAction[] = [];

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

async function mount(
  setup: Partial<Host>,
  url = '/library',
  providers: Provider[] = [],
): Promise<{
  fixture: ComponentFixture<unknown>;
  harness: RouterTestingHarness;
  grid: GridHarness;
}> {
  TestBed.configureTestingModule({
    providers: [
      provideRouter([{ path: 'library', component: Host }]),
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
  beforeAll(() => {
    HTMLElement.prototype.scrollTo ??= () => undefined;
  });

  it('S4.2.1: columns from set', async () => {
    const { grid } = await mount({
      source: createFakeMediaList({ rows: fakeMediaRows('track', 3) }),
    });
    expect(await grid.getHeaders()).toEqual([
      'Title',
      'Artist',
      'Album',
      'Year',
      'Time',
      'Genres',
    ]);
    const rows = await grid.getRows();
    expect(await rows[0].getCellTexts()).toEqual([
      'Track 0',
      'Artist 0',
      'Album 0',
      '2000',
      '3:00',
      'Jazz, Bop',
    ]);
  });

  it('S4.2.1: columns from set (inbox, missing)', async () => {
    const rows = fakeMediaRows('inbox', 3);
    const { grid } = await mount({
      source: createFakeMediaList({ kind: 'inbox', rows }),
      columns: 'inbox',
    });
    expect(await grid.getHeaders()).toEqual([
      'Path',
      'Title',
      'Artist',
      'Album',
      'Format',
    ]);
    expect(await (await grid.getRows())[0].getCellTexts()).toEqual([
      'inbox/0.flac',
      'File 0',
      'Artist 0',
      'Album 0',
      'FLAC',
    ]);
  });

  it('S4.2.1: columns from set (null value)', async () => {
    const rows = fakeMediaRows('track', 1);
    rows[0] = { ...rows[0], values: { ...rows[0].values, year: null } };
    const { grid } = await mount({
      source: createFakeMediaList({ rows }),
    });
    expect((await (await grid.getRows())[0].getCellTexts())[3]).toBe('—');
  });

  it('S4.2.1: url owns sort', async () => {
    const source = createFakeMediaList();
    const { fixture, grid } = await mount({ source }, '/library?sort=title-');
    expect(source.calls[0].sort).toBe('title-');
    expect(await grid.getSort('Title')).toBe('descending');

    await grid.sortBy('Artist');
    await settle(fixture);
    expect(decodeURIComponent(TestBed.inject(Router).url)).toContain(
      'sort=artist+',
    );
    const last = source.calls[source.calls.length - 1];
    expect(last.sort).toBe('artist+');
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

  describe('selection', () => {
    const tgt = (id: number) => ({ kind: 'track', id });
    const rowAt = async (grid: GridHarness, index: number) => {
      for (const row of await grid.getRows()) {
        if ((await row.getIndex()) === index) return row;
      }
      throw new Error(`row ${index} not rendered`);
    };
    const button = (fixture: ComponentFixture<unknown>, text: string) =>
      Array.from<HTMLButtonElement>(
        (fixture.nativeElement as HTMLElement).querySelectorAll(
          'rnf-toolbar button',
        ),
      ).find((b) => b.textContent?.trim() === text);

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

      await (await rowAt(grid, 0)).click();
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
      await (await rowAt(grid, 0)).click();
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

    it('S4.2.2: row opens editor', async () => {
      const open = vi.fn().mockResolvedValue(undefined);
      const { fixture, grid } = await mount(
        { source: createFakeMediaList({ rows: fakeMediaRows('track', 3) }) },
        '/library',
        [{ provide: MediaEditor, useValue: { open } }],
      );
      await (await rowAt(grid, 1)).click();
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
});
