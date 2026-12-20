import { inject, Injectable } from '@angular/core';
import { RnfModals } from '@rn-forge/ng-tailwind';
import { firstValueFrom } from 'rxjs';
import { ApplyResult } from '../dry-run/dry-run-flow';
import { MediaTarget } from '../media/media';
import { BulkEditData, BulkEditPanel } from './bulk-edit-panel';

/** Opens the bulk edit panel for a selection of one kind of target. */
@Injectable({ providedIn: 'root' })
export class BulkEdit {
  private readonly modals = inject(RnfModals);

  /** Resolves with the apply's result, or null when the panel is dismissed. */
  async open(targets: readonly MediaTarget[]): Promise<ApplyResult | null> {
    const ref = this.modals.open<
      BulkEditPanel,
      BulkEditData,
      ApplyResult | null
    >(BulkEditPanel, { size: 'drawer', data: { targets: [...targets] } });
    return (await firstValueFrom(ref.closed, { defaultValue: null })) ?? null;
  }
}
