import { CdkVirtualScrollViewport } from '@angular/cdk/scrolling';
import { TestbedHarnessEnvironment } from '@angular/cdk/testing/testbed';
import { HttpErrorResponse, HttpHeaders } from '@angular/common/http';
import { Component, inject, Injector, signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { Invalidation, provideRnForgeCoreConfig } from '@rn-forge/ng/core';
import { createWindowedList } from '@rn-forge/ng/data';
import { RnfGrid, RnfGridCell, RnfGridColumn } from '@rn-forge/ng-tailwind';
import { GridHarness } from '@rn-forge/ng-tailwind/testing';
import { Observable, of, throwError } from 'rxjs';
import { fromCursorPages } from '../../core/cursor-source';
import { MediaEditor } from '../media-editor/media-editor';
import { EditorTarget } from '../media/media';
import { Details, DETAILS_SOURCES, DetailsSource, ItemTarget } from './details';
import { ListFrame } from './list-frame';

interface Row {
  id: string;
  title: string;
  target: EditorTarget;
}

const ROWS: Row[] = [
  { id: 't', title: 'Track', target: { kind: 'track', id: 1 } },
  { id: 'a', title: 'Album', target: { kind: 'album', id: 'a1' } },
];
const [TRACK, ALBUM] = ROWS.map((r) => r.target);

const trackRows = (count: number): Row[] =>
  Array.from({ length: count }, (_, i) => ({
    id: `t${i + 1}`,
    title: `Track ${i + 1}`,
    target: { kind: 'track', id: i + 1 },
  }));

@Component({
  imports: [ListFrame, RnfGrid, RnfGridColumn, RnfGridCell],
  template: `<app-list-frame
    #frame
    style="height: 300px"
    [panel]="panel()"
    [drawer]="drawer()"
    [siblings]="siblings"
    (opened)="opened.push($event)">
    <rnf-grid
      class="min-h-0 min-w-0 flex-1"
      [list]="list"
      [rowClick]="frame.rowClick()"
      (rowFocus)="frame.show($event?.row?.target ?? null)"
      (rowActivate)="frame.activate($event.row.target)">
      <rnf-grid-column id="title" header="Title" width="1fr">
        <ng-template [rnfGridCell]="list" let-row>{{ row.title }}</ng-template>
      </rnf-grid-column>
    </rnf-grid>
  </app-list-frame>`,
})
class Host {
  static rows: Row[] = ROWS;
  private readonly rows = Host.rows;
  readonly panel = signal(true);
  readonly drawer = signal(true);
  readonly siblings = this.rows.map((r) => r.target);
  readonly opened: ItemTarget[] = [];
  readonly list = createWindowedList(
    fromCursorPages<Row>(() =>
      Promise.resolve({ items: this.rows, totalSize: this.rows.length }),
    ),
    { rowId: (row: Row) => row.id, pageSize: 100, injector: inject(Injector) },
  );
}

const wait = (ms = 200) => new Promise((r) => setTimeout(r, ms));

const setWidth = (value: number) => {
  Object.defineProperty(window, 'innerWidth', { configurable: true, value });
  window.dispatchEvent(new Event('resize'));
};

const problem = (status: number, type: string, detail: string) =>
  new HttpErrorResponse({
    status,
    url: '/v1/tracks/1',
    headers: new HttpHeaders({ 'Content-Type': 'application/problem+json' }),
    error: { type, title: 'Problem', status, detail },
  });

async function settle(fixture: ComponentFixture<unknown>) {
  for (let i = 0; i < 3; i++) {
    fixture.detectChanges();
    await fixture.whenStable();
  }
}

async function mount(
  width: number,
  inputs: { panel?: boolean; drawer?: boolean; rows?: Row[] } = {},
) {
  setWidth(width);
  Host.rows = inputs.rows ?? ROWS;
  const loads: ItemTarget[] = [];
  const answer: { next: () => Observable<Details> } = {
    next: () =>
      of({ title: 'First', facts: [], actions: ['play', 'open', 'edit'] }),
  };
  const source: DetailsSource = {
    load: (target) => {
      loads.push(target);
      return answer.next();
    },
  };
  const current = signal<EditorTarget | null>(null);
  const closing: { resolve: () => void } = { resolve: () => undefined };
  const editor = {
    current,
    open: vi.fn(
      () =>
        new Promise<void>((resolve) => {
          closing.resolve = resolve;
        }),
    ),
  };
  TestBed.configureTestingModule({
    providers: [
      provideRnForgeCoreConfig({ appName: 'apollo' }),
      { provide: MediaEditor, useValue: editor },
      {
        provide: DETAILS_SOURCES,
        useValue: { track: source, album: source },
      },
    ],
  });
  const fixture = TestBed.createComponent(Host);
  const host = fixture.componentInstance;
  host.panel.set(inputs.panel ?? true);
  host.drawer.set(inputs.drawer ?? true);
  await settle(fixture);
  const grid = await TestbedHarnessEnvironment.harnessForFixture(
    fixture,
    GridHarness,
  );
  const el = fixture.nativeElement as HTMLElement;
  const row = async (index: number) => (await grid.getRows())[index];
  /** Waits past the panel's load delay. */
  const loaded = async () => {
    await settle(fixture);
    await wait();
    await settle(fixture);
  };
  const enter = async (index: number) => {
    el.querySelector(`[role=row][data-row-index="${index}"]`)!.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }),
    );
    await settle(fixture);
  };
  const panel = () => el.querySelector<HTMLElement>('app-details-panel');
  return {
    fixture,
    el,
    host,
    row,
    loaded,
    enter,
    panel,
    loads,
    answer,
    editor,
    closing,
  };
}

describe('list frame', () => {
  beforeAll(() => {
    HTMLElement.prototype.scrollTo ??= () => undefined;
  });
  afterEach(() => setWidth(1024));

  it('S4.9.2: panel off', async () => {
    const m = await mount(1280, { panel: false });
    await (await m.row(0)).click();
    await m.loaded();
    expect(m.panel()).toBeNull();
    expect(m.loads).toEqual([]);
    expect(m.editor.open).toHaveBeenCalledTimes(1);
    expect(m.editor.open).toHaveBeenCalledWith(TRACK, [TRACK, ALBUM]);
  });

  it('S4.9.2: drawer off', async () => {
    const m = await mount(1280, { drawer: false });
    await (await m.row(0)).click();
    await m.loaded();
    const buttons = Array.from(m.panel()!.querySelectorAll('button')).map((b) =>
      b.textContent?.trim(),
    );
    expect(buttons).toEqual(['Play', 'Open']);

    await (await m.row(0)).doubleClickCell();
    await settle(m.fixture);
    expect(m.host.opened).toEqual([TRACK]);
    await m.enter(0);
    expect(m.host.opened).toEqual([TRACK, TRACK]);
    expect(m.editor.open).not.toHaveBeenCalled();
  });

  it('S4.9.2: width', async () => {
    const wide = await mount(1280);
    expect(wide.panel()).not.toBeNull();
    for (const width of [1000, 390]) {
      TestBed.resetTestingModule();
      const m = await mount(width);
      await (await m.row(0)).click();
      await m.loaded();
      expect(m.panel()).toBeNull();
      expect(m.loads).toEqual([]);
    }
  });

  it('S4.9.2: album', async () => {
    const narrow = await mount(1000);
    await (await narrow.row(1)).click();
    await settle(narrow.fixture);
    expect(narrow.host.opened).toEqual([ALBUM]);
    expect(narrow.editor.open).not.toHaveBeenCalled();

    TestBed.resetTestingModule();
    const wide = await mount(1280);
    await (await wide.row(1)).doubleClickCell();
    await settle(wide.fixture);
    expect(wide.editor.open).toHaveBeenCalledTimes(1);
    expect(wide.editor.open).toHaveBeenCalledWith(ALBUM, [TRACK, ALBUM]);
    expect(wide.host.opened).toEqual([]);
  });

  it('S4.9.2: stays current', async () => {
    const m = await mount(1280);
    const invalidation = TestBed.inject(Invalidation);
    const title = () => m.panel()!.querySelector('h2')?.textContent?.trim();
    await (await m.row(0)).click();
    await m.loaded();
    expect(title()).toBe('First');

    m.answer.next = () => of({ title: 'Second', facts: [], actions: [] });
    invalidation.invalidate('tracks');
    await m.loaded();
    expect(title()).toBe('Second');
    expect(m.loads).toEqual([TRACK, TRACK]);

    invalidation.invalidate('albums');
    await m.loaded();
    expect(m.loads).toEqual([TRACK, TRACK]);

    m.answer.next = () =>
      throwError(() => problem(404, '/problems/not-found', 'Gone'));
    invalidation.invalidate('tracks');
    await m.loaded();
    expect(m.panel()!.textContent?.trim()).toBe(
      'Select a row to see its details',
    );

    m.answer.next = () =>
      throwError(() => problem(503, '/problems/unavailable', 'Rebuilding'));
    invalidation.invalidate('tracks');
    await m.loaded();
    expect(m.panel()!.textContent).toContain('Could not load the details');
    expect(m.panel()!.textContent).toContain('Rebuilding');
  });

  it('S4.9.2: own scroll', async () => {
    const m = await mount(1280);
    const panel = m.panel()!;
    expect(panel.classList).toContain('overflow-y-auto');
    expect(panel.contains(m.el.querySelector('rnf-grid'))).toBe(false);
  });

  const rowEl = (el: HTMLElement, index: number) =>
    el.querySelector<HTMLElement>(`[role=row][data-row-index="${index}"]`)!;
  const focusedRows = (el: HTMLElement) =>
    [...el.querySelectorAll<HTMLElement>('.rnf-grid-row-focused')].map((r) =>
      Number(r.dataset['rowIndex']),
    );
  const button = (panel: HTMLElement, text: string) =>
    [...panel.querySelectorAll('button')].find(
      (b) => b.textContent?.trim() === text,
    )!;
  /** A button outside the frame, holding the keyboard focus. */
  const outside = () => {
    const other = document.body.appendChild(document.createElement('button'));
    other.focus();
    return other;
  };

  it('S4.9.3: follows the drawer', async () => {
    const rows = trackRows(3);
    const m = await mount(1280, { rows });
    await (await m.row(1)).doubleClickCell();
    await m.loaded();
    for (const index of [2, 1]) {
      m.editor.current.set(rows[index].target);
      await m.loaded();
      expect(focusedRows(m.el)).toEqual([index]);
      expect(m.loads[m.loads.length - 1]).toEqual(rows[index].target);
    }
  });

  it('S4.9.3: scrolls', async () => {
    const rows = trackRows(100);
    const m = await mount(1280, { rows });
    const second = rowEl(m.el, 1);
    const intoView = vi.fn();
    second.scrollIntoView = intoView;
    const toIndex = vi.spyOn(
      CdkVirtualScrollViewport.prototype,
      'scrollToIndex',
    );
    try {
      m.editor.current.set(rows[1].target);
      await settle(m.fixture);
      expect(intoView).toHaveBeenCalledWith({ block: 'nearest' });
      expect(toIndex).not.toHaveBeenCalled();

      expect(rowEl(m.el, 99)).toBeNull();
      m.editor.current.set(rows[99].target);
      await settle(m.fixture);
      expect(toIndex).toHaveBeenCalledWith(99);
    } finally {
      toIndex.mockRestore();
      delete (second as Partial<HTMLElement>).scrollIntoView;
    }
  });

  it('S4.9.3: keyboard focus', async () => {
    const rows = trackRows(3);
    const m = await mount(1280, { rows });
    await (await m.row(0)).click();
    rowEl(m.el, 0).focus();
    await m.enter(0);
    expect(m.editor.open).toHaveBeenCalledTimes(1);
    const other = outside();
    try {
      m.editor.current.set(rows[1].target);
      await settle(m.fixture);
      expect(document.activeElement).toBe(other);

      m.editor.current.set(null);
      m.closing.resolve();
      await settle(m.fixture);
      expect(document.activeElement).toBe(rowEl(m.el, 1));
      rowEl(m.el, 1).dispatchEvent(
        new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }),
      );
      await settle(m.fixture);
      expect(document.activeElement).toBe(rowEl(m.el, 2));
    } finally {
      other.remove();
    }
  });

  it('S4.9.3: keyboard focus (Edit)', async () => {
    const rows = trackRows(3);
    const m = await mount(1280, { rows });
    await (await m.row(0)).click();
    await m.loaded();
    const edit = button(m.panel()!, 'Edit');
    edit.focus();
    edit.click();
    await settle(m.fixture);
    expect(m.editor.open).toHaveBeenCalledTimes(1);
    m.editor.current.set(rows[1].target);
    await settle(m.fixture);
    m.editor.current.set(null);
    edit.focus();
    m.closing.resolve();
    await settle(m.fixture);
    expect(document.activeElement?.closest('[data-row-index]')).toBeNull();
  });

  it('S4.9.3: after a checkbox', async () => {
    const rows = trackRows(3);
    const m = await mount(1280, { rows });
    await (await m.row(0)).click();
    await m.loaded();
    // As a checkbox click: the panel stays on the first row.
    const box = document.createElement('input');
    box.type = 'checkbox';
    const cell = rowEl(m.el, 1).querySelector('[role=gridcell]')!;
    cell.appendChild(box);
    box.click();
    box.remove();
    await m.loaded();
    expect(focusedRows(m.el)).toEqual([1]);
    expect(m.loads[m.loads.length - 1]).toEqual(rows[0].target);

    button(m.panel()!, 'Edit').click();
    m.editor.current.set(rows[0].target);
    await m.loaded();
    expect(focusedRows(m.el)).toEqual([0]);
    m.editor.current.set(rows[2].target);
    await m.loaded();
    expect(m.loads[m.loads.length - 1]).toEqual(rows[2].target);
  });

  it('S4.9.3: not in the list', async () => {
    const m = await mount(1280, { rows: trackRows(3) });
    await (await m.row(1)).click();
    await m.loaded();
    const loads = [...m.loads];
    m.editor.current.set({ kind: 'track', id: 99 });
    await m.loaded();
    expect(focusedRows(m.el)).toEqual([1]);
    expect(m.loads).toEqual(loads);
  });
});
