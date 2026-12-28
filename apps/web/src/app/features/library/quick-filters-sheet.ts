import { DialogRef } from '@angular/cdk/dialog';
import {
  ChangeDetectionStrategy,
  Component,
  computed,
  effect,
  inject,
} from '@angular/core';
import {
  RnfButton,
  RnfModal,
  RnfModalActions,
  RnfModalTitle,
} from '@rn-forge/ng-tailwind';
import { Viewport } from '../../core/viewport';
import { QuickFilters } from './quick-filters';

/**
 * The quick filters over the page, below 1440 px: a start drawer, the full
 * width below 820 px, where choosing a value closes it.
 */
@Component({
  selector: 'app-quick-filters-sheet',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [QuickFilters, RnfButton, RnfModal, RnfModalActions, RnfModalTitle],
  template: `
    <rnf-modal
      [class]="
        phone() ? '[--rnf-drawer-width:100vw]' : '[--rnf-drawer-width:320px]'
      ">
      <h2 rnfModalTitle>Genres &amp; artists</h2>
      <app-quick-filters (chosen)="chosen()" />
      <button type="button" rnfButton rnfModalActions (click)="ref.close()">
        Done
      </button>
    </rnf-modal>
  `,
})
export class QuickFiltersSheet {
  protected readonly ref = inject(DialogRef);
  private readonly viewport = inject(Viewport);
  protected readonly phone = computed(() => this.viewport.layout() === 'tabs');

  constructor() {
    // The page shows the column from 1440 px.
    effect(() => {
      if (this.viewport.wide()) this.ref.close();
    });
  }

  protected chosen(): void {
    if (this.phone()) this.ref.close();
  }
}
