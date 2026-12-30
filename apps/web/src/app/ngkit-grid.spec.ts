import { Component, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { TestbedHarnessEnvironment } from '@angular/cdk/testing/testbed';
import { RnfGrid, RnfGridColumn } from '@rn-forge/ng-tailwind';
import { GridHarness } from '@rn-forge/ng-tailwind/testing';
import {
  createGridSelection,
  createWindowedList,
  fromArray,
} from '@rn-forge/ng/data';

interface Row {
  id: number;
  title: string;
}

@Component({
  selector: 'app-test-grid',
  imports: [RnfGrid, RnfGridColumn],
  template: `
    <rnf-grid [list]="list" [selection]="selection" style="height: 300px">
      <rnf-grid-column id="title" header="Title" />
    </rnf-grid>
  `,
})
class Host {
  readonly list = createWindowedList(
    fromArray(
      signal(
        Array.from({ length: 100 }, (_, i) => ({ id: i, title: `Track ${i}` })),
      ),
    ),
    { rowId: (r: Row) => r.id, pageSize: 100 },
  );
  readonly selection = createGridSelection(this.list, { mode: 'multi' });
}

describe('ngkit grid', () => {
  it('S3.5.1: range select', async () => {
    const fixture = TestBed.createComponent(Host);
    for (let i = 0; i < 3; i++) {
      fixture.detectChanges();
      await fixture.whenStable();
    }
    const grid = await TestbedHarnessEnvironment.harnessForFixture(
      fixture,
      GridHarness,
    );
    expect(await grid.getState()).toBe('rows');

    const rowAt = async (index: number) => {
      for (const row of await grid.getRows()) {
        if ((await row.getIndex()) === index) return row;
      }
      throw new Error(`row ${index} not rendered`);
    };

    await (await rowAt(2)).click();
    await (await rowAt(6)).click({ shift: true });

    const { selection } = fixture.componentInstance;
    expect(selection.count()).toBe(5);
    const state = selection.state();
    expect(state.mode).toBe('ids');
    if (state.mode === 'ids') {
      expect([...state.ids].sort((a, b) => a - b)).toEqual([2, 3, 4, 5, 6]);
    }
    expect(await (await rowAt(2)).isSelected()).toBe(true);
    expect(await (await rowAt(6)).isSelected()).toBe(true);
    expect(await (await rowAt(1)).isSelected()).toBe(false);
  });

  it('S3.5.2: click still selects', async () => {
    const fixture = TestBed.createComponent(Host);
    for (let i = 0; i < 3; i++) {
      fixture.detectChanges();
      await fixture.whenStable();
    }
    const grid = await TestbedHarnessEnvironment.harnessForFixture(
      fixture,
      GridHarness,
    );
    const [first, second] = await grid.getRows();
    await first.click();
    await second.click();
    expect(await first.isSelected()).toBe(false);
    expect(await second.isSelected()).toBe(true);
    expect(fixture.componentInstance.selection.count()).toBe(1);
  });
});
