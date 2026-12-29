import {
  ChangeDetectionStrategy,
  Component,
  computed,
  input,
  output,
} from '@angular/core';
import {
  RnfButton,
  RnfMenu,
  RnfMenuGroup,
  RnfMenuItemRadio,
  RnfMenuTrigger,
} from '@rn-forge/ng-tailwind';

/** One order a sort menu offers; a null `term` is the list's own order. */
export interface SortOrder {
  label: string;
  term: string | null;
}

/** A Sort button over a menu of orders; the caller owns the chosen one. */
@Component({
  selector: 'app-sort-menu',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RnfButton, RnfMenu, RnfMenuGroup, RnfMenuItemRadio, RnfMenuTrigger],
  template: `
    <button
      type="button"
      rnfButton
      [attr.aria-label]="label()"
      [rnfMenuTriggerFor]="menu">
      Sort
    </button>
    <ng-template #menu>
      <rnf-menu label="Sort">
        <rnf-menu-group label="Order">
          @for (order of orders(); track order.term) {
            <button
              type="button"
              rnfMenuItemRadio
              [checked]="order.term === current()"
              (triggered)="chosen.emit(order.term)">
              {{ order.label }}
            </button>
          }
        </rnf-menu-group>
      </rnf-menu>
    </ng-template>
  `,
})
export class SortMenu {
  readonly orders = input.required<readonly SortOrder[]>();
  readonly current = input.required<string | null>();
  readonly chosen = output<string | null>();

  protected readonly label = computed(() => {
    const order = this.orders().find((o) => o.term === this.current());
    return order ? `Sort: ${order.label}` : 'Sort';
  });
}
