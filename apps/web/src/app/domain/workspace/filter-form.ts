import {
  ChangeDetectionStrategy,
  Component,
  computed,
  input,
  OnInit,
  output,
} from '@angular/core';
import { RnfButton, RnfControl, RnfField } from '@rn-forge/ng-tailwind';
import { FILTER_FIELDS, FILTER_LABELS, Filters } from './query-filters';

/** The field filters as a form; the caller owns the query and what holds it. */
@Component({
  selector: 'app-filter-form',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RnfButton, RnfControl, RnfField],
  template: `
    <form class="flex flex-col gap-3" (submit)="apply($event)">
      @for (field of fields; track field) {
        <rnf-field [label]="labels[field]">
          <input
            rnfControl
            [value]="draft[field] ?? ''"
            (input)="draft[field] = $any($event.target).value" />
        </rnf-field>
      }
      <div class="flex justify-end gap-2">
        <button type="button" rnfButton (click)="cancelled.emit()">
          Cancel
        </button>
        <button
          type="button"
          rnfButton
          [disabled]="empty()"
          (click)="applied.emit({})">
          Clear filters
        </button>
        <button type="submit" rnfButton variant="primary">Apply</button>
      </div>
    </form>
  `,
})
export class FilterForm implements OnInit {
  readonly filters = input.required<Filters>();
  readonly applied = output<Filters>();
  readonly cancelled = output<void>();

  protected readonly fields = FILTER_FIELDS;
  protected readonly labels = FILTER_LABELS;
  protected readonly empty = computed(
    () => Object.keys(this.filters()).length === 0,
  );
  /** Copied once, so typing is not overwritten by the caller. */
  protected draft: Filters = {};

  ngOnInit(): void {
    this.draft = { ...this.filters() };
  }

  protected apply(event: Event): void {
    event.preventDefault();
    this.applied.emit({ ...this.draft });
  }
}
