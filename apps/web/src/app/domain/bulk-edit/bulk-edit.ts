import { inject, Injectable } from '@angular/core';
import { RnfModals } from '@rn-forge/ng-tailwind';
import { firstValueFrom } from 'rxjs';
import { ApplyResult } from '../dry-run/dry-run-flow';
import { MediaTarget } from '../media/media';
import { BULK_ADAPTERS } from './bulk';
import { BulkEditData, BulkEditPanel } from './bulk-edit-panel';

/** Opens the bulk edit panel for a selection of one kind of target. */
@Injectable({ providedIn: 'root' })
export class BulkEdit {
  private readonly modals = inject(RnfModals);
  private readonly adapters = inject(BULK_ADAPTERS, { optional: true });

  /**
   * Resolves with the apply's result, or null when the panel is dismissed.
   * `options.fields` limits the panel to those keys, in that order.
   */
  async open(
    targets: readonly MediaTarget[],
    options?: { fields?: string[] },
  ): Promise<ApplyResult | null> {
    const kind = targets[0].kind;
    const adapter = this.adapters?.[kind];
    if (!adapter) throw new Error(`No bulk adapter for ${kind}`);
    const ref = this.modals.open<
      BulkEditPanel,
      BulkEditData,
      ApplyResult | null
    >(BulkEditPanel, {
      size: 'drawer',
      data: { targets: [...targets], adapter, fields: options?.fields },
    });
    return (await firstValueFrom(ref.closed, { defaultValue: null })) ?? null;
  }
}
