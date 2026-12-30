import {
  ChangeDetectionStrategy,
  Component,
  computed,
  input,
  OnInit,
  output,
} from '@angular/core';
import { RnfButton, RnfControl, RnfField } from '@rn-forge/ng-tailwind';
import {
  EXACT_FILTERS,
  ExactName,
  FilterResult,
  SUGGESTED_FIELDS,
} from './exact-filters';
import { ExactFilters } from './media-list';
import { FieldSet, Filters, LIBRARY_FIELDS } from './query-filters';
import { SuggestInput } from './suggest-input';

/** The field filters as a form; the caller owns the query and what holds it. */
@Component({
  selector: 'app-filter-form',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RnfButton, RnfControl, RnfField, SuggestInput],
  template: `
    <form class="flex flex-col gap-3" (submit)="apply($event)">
      @for (field of fields(); track field.key) {
        @switch (field.kind) {
          @case ('select') {
            <rnf-field [label]="field.label">
              <select
                rnfControl
                (change)="draft[field.key] = $any($event.target).value">
                <option value="" [selected]="!draft[field.key]">Any</option>
                @for (option of field.options; track option) {
                  <option
                    [value]="option"
                    [selected]="draft[field.key] === option">
                    {{ option }}
                  </option>
                }
              </select>
            </rnf-field>
          }
          @case ('dates') {
            @let range = dates(field.key);
            <rnf-field [label]="field.label + ' from'">
              <input
                rnfControl
                type="date"
                [value]="range.from"
                (input)="
                  setDates(field.key, $any($event.target).value, range.to)
                " />
            </rnf-field>
            <rnf-field [label]="field.label + ' to'">
              <input
                rnfControl
                type="date"
                [value]="range.to"
                (input)="
                  setDates(field.key, range.from, $any($event.target).value)
                " />
            </rnf-field>
          }
          @default {
            <rnf-field [label]="field.label">
              @if (suggested.has(field.key)) {
                <app-suggest-input
                  [field]="$any(field.key)"
                  [value]="draft[field.key] ?? ''"
                  (valueChange)="draft[field.key] = $event"
                  (picked)="picked[field.key] = $event" />
              } @else {
                <input
                  rnfControl
                  [value]="draft[field.key] ?? ''"
                  (input)="draft[field.key] = $any($event.target).value" />
              }
            </rnf-field>
          }
        }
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
  readonly fields = input<FieldSet>(LIBRARY_FIELDS);
  readonly exact = input<ExactFilters>({});
  /** The parameters that can apply a value exactly. */
  readonly exactFilters = input<readonly ExactName[]>([]);
  readonly applied = output<FilterResult>();
  readonly cancelled = output<void>();

  protected readonly empty = computed(
    () =>
      Object.keys(this.filters()).length === 0 &&
      Object.keys(this.exact()).length === 0,
  );
  protected readonly suggested = SUGGESTED_FIELDS;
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

  /** The draft's two days; `A` is both, `A..B` either end. */
  protected dates(key: string): { from: string; to: string } {
    const value = this.draft[key] ?? '';
    const [from, to = from] = value.split('..');
    return { from, to };
  }

  protected setDates(key: string, from: string, to: string): void {
    if (from === to) this.draft[key] = from;
    else this.draft[key] = `${from}..${to}`;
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
