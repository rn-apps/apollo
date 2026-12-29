import {
  ChangeDetectionStrategy,
  Component,
  computed,
  input,
  OnInit,
  output,
} from '@angular/core';
import { RnfButton, RnfControl, RnfField } from '@rn-forge/ng-tailwind';
import { EXACT_FILTERS, ExactName, FilterResult } from './exact-filters';
import { ExactFilters } from './media-list';
import {
  FILTER_FIELDS,
  FILTER_LABELS,
  FilterField,
  Filters,
} from './query-filters';
import { SuggestInput } from './suggest-input';

/** The field filters as a form; the caller owns the query and what holds it. */
@Component({
  selector: 'app-filter-form',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RnfButton, RnfControl, RnfField, SuggestInput],
  template: `
    <form class="flex flex-col gap-3" (submit)="apply($event)">
      @for (field of fields; track field) {
        <rnf-field [label]="labels[field]">
          @if (suggested().has(field)) {
            <app-suggest-input
              [field]="field"
              [value]="draft[field] ?? ''"
              (valueChange)="draft[field] = $event"
              (picked)="picked[field] = $event" />
          } @else {
            <input
              rnfControl
              [value]="draft[field] ?? ''"
              (input)="draft[field] = $any($event.target).value" />
          }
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
          (click)="applied.emit({ filters: {}, exact: {} })">
          Clear filters
        </button>
        <button type="submit" rnfButton variant="primary">Apply</button>
      </div>
    </form>
  `,
})
export class FilterForm implements OnInit {
  readonly filters = input.required<Filters>();
  readonly exact = input<ExactFilters>({});
  /** The fields that suggest values and can apply one exactly. */
  readonly exactFilters = input<readonly ExactName[]>([]);
  readonly applied = output<FilterResult>();
  readonly cancelled = output<void>();

  protected readonly fields = FILTER_FIELDS;
  protected readonly labels = FILTER_LABELS;
  protected readonly empty = computed(
    () =>
      Object.keys(this.filters()).length === 0 &&
      Object.keys(this.exact()).length === 0,
  );
  protected readonly suggested = computed(
    () =>
      new Set<FilterField>(
        this.exactFilters().map((name) => EXACT_FILTERS[name]),
      ),
  );
  /** Copied once, so typing is not overwritten by the caller. */
  protected draft: Filters = {};
  /** What each box started with. */
  private started: Filters = {};
  /** The value last picked from each box's suggestions. */
  protected readonly picked: Filters = {};

  ngOnInit(): void {
    this.draft = { ...this.filters() };
    for (const name of this.exactFilters()) {
      const value = this.exact()[name];
      if (value) this.draft[EXACT_FILTERS[name]] = value;
    }
    this.started = { ...this.draft };
  }

  protected apply(event: Event): void {
    event.preventDefault();
    const filters = { ...this.draft };
    const exact: Partial<Record<ExactName, string>> = {};
    for (const name of this.exactFilters()) {
      const field = EXACT_FILTERS[name];
      const text = this.draft[field] ?? '';
      let term: string | undefined = text;
      if (text && text === this.picked[field]) {
        exact[name] = text;
        term = undefined;
      } else if (text === (this.started[field] ?? '')) {
        const value = this.exact()[name];
        if (value) exact[name] = value;
        term = this.filters()[field];
      }
      if (term) filters[field] = term;
      else delete filters[field];
    }
    this.applied.emit({ filters, exact });
  }
}
