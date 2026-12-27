import { DIALOG_DATA, DialogRef } from '@angular/cdk/dialog';
import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import {
  RnfButton,
  RnfControl,
  RnfField,
  RnfModal,
  RnfModalActions,
  RnfModalTitle,
} from '@rn-forge/ng-tailwind';
import { FILTER_FIELDS, FilterField, Filters } from './query-filters';

/** What the filter panel is opened with. */
export interface FilterPanelData {
  filters: Filters;
}

const LABELS: Record<FilterField, string> = {
  title: 'Title',
  artist: 'Artist',
  album: 'Album',
  albumartist: 'Album artist',
  genres: 'Genre',
  year: 'Year',
};

/** The side panel of field filters; closes with them, or null when dismissed. */
@Component({
  selector: 'app-filter-panel',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    RnfButton,
    RnfControl,
    RnfField,
    RnfModal,
    RnfModalActions,
    RnfModalTitle,
  ],
  template: `
    <rnf-modal>
      <h2 rnfModalTitle>Filters</h2>
      <form
        id="filter-panel-form"
        class="flex flex-col gap-3"
        (submit)="apply($event)">
        @for (field of fields; track field) {
          <rnf-field [label]="labels[field]">
            <input
              rnfControl
              [value]="draft[field] ?? ''"
              (input)="draft[field] = $any($event.target).value" />
          </rnf-field>
        }
      </form>
      <div rnfModalActions class="flex gap-2">
        <button type="button" rnfButton (click)="ref.close(null)">
          Cancel
        </button>
        <button
          type="button"
          rnfButton
          [disabled]="empty"
          (click)="ref.close({})">
          Clear filters
        </button>
        <button
          type="submit"
          form="filter-panel-form"
          rnfButton
          variant="primary">
          Apply
        </button>
      </div>
    </rnf-modal>
  `,
})
export class FilterPanel {
  private readonly data = inject<FilterPanelData>(DIALOG_DATA);
  protected readonly ref = inject<DialogRef<Filters | null>>(DialogRef);
  protected readonly fields = FILTER_FIELDS;
  protected readonly labels = LABELS;
  protected readonly draft: Filters = { ...this.data.filters };
  protected readonly empty = Object.keys(this.data.filters).length === 0;

  protected apply(event: Event): void {
    event.preventDefault();
    this.ref.close(this.draft);
  }
}
