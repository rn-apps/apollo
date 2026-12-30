import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  input,
  linkedSignal,
} from '@angular/core';
import {
  RnfButton,
  RnfControl,
  RnfField,
  RnfModals,
  RnfPopover,
  RnfPopoverTrigger,
  RnfSelectionChip,
} from '@rn-forge/ng-tailwind';
import { firstValueFrom } from 'rxjs';
import { urlState } from '../../core/url-state';
import { Viewport } from '../../core/viewport';
import {
  EXACT_FILTERS,
  ExactName,
  FilterResult,
  readExact,
} from './exact-filters';
import { FilterForm } from './filter-form';
import { FilterSheet, FilterSheetData } from './filter-sheet';
import {
  FieldSet,
  LIBRARY_FIELDS,
  QuerySyntax,
  readFilters,
  writeFilters,
} from './query-filters';
import { SortMenu, SortOrder } from './sort-menu';

/** A list's query box, field filters and chips; it owns the URL state it edits. */
@Component({
  selector: 'app-search-box',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'block flex-none' },
  imports: [
    FilterForm,
    RnfButton,
    RnfControl,
    RnfField,
    RnfPopover,
    RnfPopoverTrigger,
    RnfSelectionChip,
    SortMenu,
  ],
  template: `
    <div class="flex flex-wrap items-end gap-x-4 gap-y-2 pb-3">
      <form
        role="search"
        class="flex min-w-0 flex-1 items-start gap-2"
        [class]="phone() ? 'basis-full flex-wrap' : ''"
        (submit)="search($event)">
        <rnf-field
          class="min-w-0 flex-1 [&>.rnf-field-label]:sr-only"
          [class]="phone() ? 'basis-full' : 'max-w-[480px]'"
          [label]="label()"
          [error]="error()">
          <div class="relative">
            <input
              rnfControl
              type="search"
              class="pr-24"
              [value]="draft()"
              [placeholder]="placeholder()"
              (input)="draft.set($any($event.target).value)" />
            @if (phone()) {
              <button
                type="button"
                rnfButton
                size="sm"
                variant="ghost"
                class="absolute inset-y-0 right-1 my-auto"
                [disabled]="draftFilters() === null"
                disabledReason="The query has an OR or an open quote"
                (click)="draftFilters() !== null && openFilters()">
                {{ filtersLabel() }}
              </button>
            }
            @if (!phone()) {
              <button
                type="button"
                rnfButton
                size="sm"
                variant="ghost"
                class="absolute inset-y-0 right-1 my-auto"
                [disabled]="draftFilters() === null"
                disabledReason="The query has an OR or an open quote"
                [rnfPopoverTriggerFor]="filterPopover">
                {{ filtersLabel() }}
              </button>
              <ng-template #filterPopover let-close="close">
                <rnf-popover label="Filters">
                  <div class="w-80 max-w-full">
                    <app-filter-form
                      [filters]="draftFilters() ?? {}"
                      [fields]="fields()"
                      [exact]="urlExact()"
                      [exactFilters]="exactFilters()"
                      (applied)="applyFilters($event); close()"
                      (cancelled)="close()" />
                  </div>
                </rnf-popover>
              </ng-template>
            }
          </div>
        </rnf-field>
        <button type="submit" rnfButton>Search</button>
        @if (phone() && orders().length) {
          <app-sort-menu
            [orders]="orders()"
            [current]="sort()"
            (chosen)="url.sort.set($event)" />
        }
        @if (url.q()) {
          <button type="button" rnfButton variant="ghost" (click)="clear()">
            Clear
          </button>
        }
      </form>
      <ng-content />
    </div>
    @if (chips().length > 0) {
      <div data-testid="workspace-chips" class="flex flex-wrap gap-2 pb-3">
        @for (chip of chips(); track chip.label) {
          <rnf-selection-chip
            [count]="1"
            [label]="chip.label"
            [clearLabel]="'Remove ' + chip.label"
            (cleared)="chip.remove()" />
        }
      </div>
    }
  `,
})
export class SearchBox {
  readonly label = input.required<string>();
  readonly placeholder = input.required<string>();
  /** Shown under the box. */
  readonly error = input<string | null>(null);
  readonly fields = input<FieldSet>(LIBRARY_FIELDS);
  /** How the list reads its `q`. */
  readonly syntax = input<QuerySyntax>('beets');
  readonly exactFilters = input<readonly ExactName[]>([]);
  /** The phone's Sort menu. */
  readonly orders = input<readonly SortOrder[]>([]);
  /** The Sort menu's current term. */
  readonly sort = input<string | null>(null);

  protected readonly url = urlState();
  private readonly modals = inject(RnfModals);
  private readonly layout = inject(Viewport).layout;
  protected readonly phone = computed(() => this.layout() === 'tabs');

  protected readonly draft = linkedSignal(() => this.url.q() ?? '');
  protected readonly urlExact = computed(() =>
    readExact(this.url, this.exactFilters()),
  );
  /** The searched query's filters, which the count and the chips show. */
  protected readonly filters = computed(() =>
    readFilters(this.url.q() ?? '', this.syntax(), this.fields()),
  );
  /** The box's filters, typed text included, which the form edits. */
  protected readonly draftFilters = computed(() =>
    readFilters(this.draft(), this.syntax(), this.fields()),
  );
  protected readonly chips = computed(() => {
    const filters = this.filters() ?? {};
    const exact = this.urlExact();
    return this.fields().flatMap((def) => {
      const chips: { label: string; remove: () => void }[] = [];
      const name = this.exactFilters().find(
        (n) => EXACT_FILTERS[n] === def.key,
      );
      if (name && exact[name]) {
        chips.push({
          label: `${def.label}: ${exact[name]}`,
          remove: () => this.url[name].set(null),
        });
      }
      const value = filters[def.key];
      if (value !== undefined) {
        chips.push({
          label: def.chip(value),
          remove: () => this.removeFilter(def.key),
        });
      }
      return chips;
    });
  });
  protected readonly filtersLabel = computed(() => {
    const count = this.chips().length;
    return count > 0 ? `Filters (${count})` : 'Filters';
  });

  protected search(event: Event): void {
    event.preventDefault();
    this.url.q.set(this.draft().trim() || null);
  }

  protected clear(): void {
    this.url.q.set(null);
  }

  protected async openFilters(): Promise<void> {
    const ref = this.modals.open<
      FilterSheet,
      FilterSheetData,
      FilterResult | null
    >(FilterSheet, {
      size: 'drawer',
      data: {
        filters: this.draftFilters() ?? {},
        fields: this.fields(),
        exact: this.urlExact(),
        exactFilters: this.exactFilters(),
      },
    });
    const result = await firstValueFrom(ref.closed, {
      defaultValue: undefined,
    });
    if (result) this.applyFilters(result);
  }

  protected applyFilters({ filters, exact }: FilterResult): void {
    const next = writeFilters(
      this.draft(),
      filters,
      this.syntax(),
      this.fields(),
    );
    // The URL may already hold `next`, which would leave the box as typed.
    this.draft.set(next);
    this.url.q.set(next || null);
    for (const name of this.exactFilters()) {
      this.url[name].set(exact[name] ?? null);
    }
  }

  protected removeFilter(field: string): void {
    const q = this.url.q() ?? '';
    const next = { ...this.filters(), [field]: '' };
    this.url.q.set(writeFilters(q, next, this.syntax(), this.fields()) || null);
  }
}
