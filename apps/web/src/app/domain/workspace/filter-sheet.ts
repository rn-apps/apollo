import { DIALOG_DATA, DialogRef } from '@angular/cdk/dialog';
import {
  ChangeDetectionStrategy,
  Component,
  effect,
  inject,
} from '@angular/core';
import { RnfModal, RnfModalTitle } from '@rn-forge/ng-tailwind';
import { Viewport } from '../../core/viewport';
import { ExactName, FilterResult } from './exact-filters';
import { FilterForm } from './filter-form';
import { ExactFilters } from './media-list';
import { FieldSet, Filters } from './query-filters';

/** What the filter sheet is opened with. */
export interface FilterSheetData {
  filters: Filters;
  fields: FieldSet;
  exact: ExactFilters;
  exactFilters: readonly ExactName[];
}

/** The filter form on a phone; closes with the result, or null when dismissed. */
@Component({
  selector: 'app-filter-sheet',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [FilterForm, RnfModal, RnfModalTitle],
  template: `
    <rnf-modal class="[--rnf-drawer-width:100vw]">
      <h2 rnfModalTitle>Filters</h2>
      <app-filter-form
        [filters]="data.filters"
        [fields]="data.fields"
        [exact]="data.exact"
        [exactFilters]="data.exactFilters"
        (applied)="ref.close($event)"
        (cancelled)="ref.close(null)" />
    </rnf-modal>
  `,
})
export class FilterSheet {
  protected readonly data = inject<FilterSheetData>(DIALOG_DATA);
  protected readonly ref = inject<DialogRef<FilterResult | null>>(DialogRef);

  constructor() {
    const layout = inject(Viewport).layout;
    // From 820 px the workspace shows a popover instead.
    effect(() => {
      if (layout() !== 'tabs') this.ref.close(null);
    });
  }
}
