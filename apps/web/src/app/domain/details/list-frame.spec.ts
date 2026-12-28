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
  readonly panel = signal(true);
  readonly drawer = signal(true);
  readonly siblings = ROWS.map((r) => r.target);
  readonly opened: ItemTarget[] = [];
  readonly list = createWindowedList(
    fromCursorPages<Row>(() =>
      Promise.resolve({ items: ROWS, totalSize: ROWS.length }),
    ),
    { rowId: (row: Row) => row.id, pageSize: 10, injector: inject(Injector) },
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
  inputs: { panel?: boolean; drawer?: boolean } = {},
) {
  setWidth(width);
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
  const editor = { open: vi.fn().mockResolvedValue(undefined) };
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
});
