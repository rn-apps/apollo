import { DIALOG_DATA, DialogRef } from '@angular/cdk/dialog';
import {
  ChangeDetectionStrategy,
  Component,
  inject,
  signal,
} from '@angular/core';
import { problemMessage } from '@rn-forge/ng/core';
import {
  RnfButton,
  RnfModal,
  RnfModalActions,
  RnfModalTitle,
  RnfStateBlock,
  RnfStateHeading,
} from '@rn-forge/ng-tailwind';
import { ApplyResult, DryRunFlow } from '../dry-run/dry-run-flow';
import { MediaTarget } from '../media/media';
import { BulkAdapter, BulkOperation } from './bulk';
import { BulkForm } from './bulk-form';

/** What the bulk edit panel is opened with. */
export interface BulkEditData {
  targets: MediaTarget[];
  /** The targets' adapter, resolved by the opener: the root dialog cannot see a route's. */
  adapter: BulkAdapter;
  /** The only fields to show, in order; unknown keys are skipped. All when absent. */
  fields?: string[];
}

/** The side panel that edits many targets' tags at once and saves through the dry-run flow. */
@Component({
  selector: 'app-bulk-edit-panel',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    BulkForm,
    RnfButton,
    RnfModal,
    RnfModalActions,
    RnfModalTitle,
    RnfStateBlock,
    RnfStateHeading,
  ],
  template: `
    <rnf-modal>
      <h2 rnfModalTitle>
        Edit {{ data.targets.length }}
        {{ data.targets.length === 1 ? 'item' : 'items' }}
      </h2>
      <app-bulk-form
        [targets]="data.targets"
        [adapter]="data.adapter"
        [fields]="data.fields"
        (operations)="operations.set($event)" />
      @if (saveFailure(); as failure) {
        <rnf-state-block tone="danger" live="assertive">
          <h3 rnfStateHeading>Could not save</h3>
          <p>{{ message(failure.error) }}</p>
        </rnf-state-block>
      }
      <div rnfModalActions class="flex gap-2">
        <button type="button" rnfButton (click)="ref.close(null)">
          Cancel
        </button>
        <button
          type="button"
          rnfButton
          variant="primary"
          [disabled]="operations().length === 0 || saving()"
          (click)="save()">
          Save
        </button>
      </div>
    </rnf-modal>
  `,
})
export class BulkEditPanel {
  protected readonly data = inject<BulkEditData>(DIALOG_DATA);
  protected readonly ref = inject<DialogRef<ApplyResult | null>>(DialogRef);
  private readonly flow = inject(DryRunFlow);
  private readonly adapter = this.data.adapter;

  protected readonly saving = signal(false);
  /** The last preview or apply error, until the next attempt. */
  protected readonly saveFailure = signal<{ error: unknown } | null>(null);
  protected readonly message = problemMessage;
  /** What the form last compiled. */
  protected readonly operations = signal<BulkOperation[]>([]);

  protected async save(): Promise<void> {
    const targets = this.data.targets;
    const ops = this.operations();
    this.saving.set(true);
    this.saveFailure.set(null);
    try {
      const result = await this.flow.run({
        title: 'Edit ' + targets.length + ' items',
        preview: () => this.adapter.apply(targets, ops, true),
        apply: (token) => this.adapter.apply(targets, ops, false, token),
      });
      if (result !== null) this.ref.close(result);
    } catch (error) {
      this.saveFailure.set({ error });
    } finally {
      this.saving.set(false);
    }
  }
}
