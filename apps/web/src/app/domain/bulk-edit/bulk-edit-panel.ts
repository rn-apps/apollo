import { DIALOG_DATA, DialogRef } from '@angular/cdk/dialog';
import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  signal,
} from '@angular/core';
import {
  RnfButton,
  RnfChipsInput,
  RnfControl,
  RnfField,
  RnfModal,
  RnfModalActions,
  RnfModalTitle,
  RnfTriState,
  RnfTriStateField,
  RnfTriStateInitial,
} from '@rn-forge/ng-tailwind';
import { ApplyResult, DryRunFlow } from '../dry-run/dry-run-flow';
import { FieldDescriptor, MediaTarget, TagValue } from '../media/media';
import {
  BULK_ADAPTERS,
  BulkCommon,
  compileOperations,
  FieldDraft,
} from './bulk';

/** What the bulk edit panel is opened with. */
export interface BulkEditData {
  targets: MediaTarget[];
}

const asList = (v: TagValue): string[] => (Array.isArray(v) ? v : []);
const asText = (v: TagValue): string => (v === null ? '' : String(v));

/** The side panel that edits many targets' tags at once and saves through the dry-run flow. */
@Component({
  selector: 'app-bulk-edit-panel',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    RnfButton,
    RnfChipsInput,
    RnfControl,
    RnfField,
    RnfModal,
    RnfModalActions,
    RnfModalTitle,
    RnfTriStateField,
  ],
  template: `
    <rnf-modal>
      <h2 rnfModalTitle>Edit {{ data.targets.length }} items</h2>
      @if (common(); as c) {
        @for (field of editable(c); track field.key) {
          <rnf-field [label]="field.label">
            @if (field.kind === 'list') {
              <rnf-tri-state
                #f
                [initial]="listInitial(c, field)"
                [state]="listState(field.key)"
                (stateChange)="setState(field.key, $event)"
                [isBlank]="listBlank"
                [equals]="listEquals"
                [format]="listFormat"
                mixedLabel="Mixed"
                [clearLabel]="'Clear ' + field.label">
                <rnf-chips-input
                  [values]="f.draft() ?? []"
                  (valuesChange)="f.edit([...$event])"
                  removeLabel="Remove" />
              </rnf-tri-state>
            } @else {
              <rnf-tri-state
                #f
                [initial]="textInitial(c, field)"
                [state]="textState(field.key)"
                (stateChange)="setState(field.key, $event)"
                mixedLabel="Mixed"
                [clearLabel]="'Clear ' + field.label">
                <input
                  rnfControl
                  [value]="f.draft() ?? ''"
                  [placeholder]="f.placeholder() ?? ''"
                  (input)="f.edit($any($event.target).value)" />
              </rnf-tri-state>
            }
          </rnf-field>
        }
      }
      <div rnfModalActions>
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
  private readonly adapter = inject(BULK_ADAPTERS)[this.data.targets[0].kind];

  protected readonly common = signal<BulkCommon | null>(null);
  protected readonly states = signal<
    Readonly<Record<string, RnfTriState<FieldDraft>>>
  >({});
  protected readonly saving = signal(false);
  protected readonly untouched: RnfTriState<FieldDraft> = {
    state: 'untouched',
  };
  protected readonly operations = computed(() =>
    compileOperations(this.common()?.fields ?? [], this.states()),
  );

  protected readonly listBlank = (v: string[]): boolean => v.length === 0;
  protected readonly listEquals = (a: string[], b: string[]): boolean =>
    a.length === b.length && a.every((x, i) => x === b[i]);
  protected readonly listFormat = (v: string[]): string => v.join(', ');

  constructor() {
    void this.adapter.common(this.data.targets).then((c) => {
      this.common.set(c);
    });
  }

  protected editable(common: BulkCommon): FieldDescriptor[] {
    return common.fields.filter((f) => !f.readOnly);
  }

  protected textInitial(
    common: BulkCommon,
    field: FieldDescriptor,
  ): RnfTriStateInitial<string> {
    const initial = common.values[field.key];
    return 'mixed' in initial
      ? { mixed: initial.mixed.map(asText) }
      : { value: asText(initial.value) };
  }

  protected listInitial(
    common: BulkCommon,
    field: FieldDescriptor,
  ): RnfTriStateInitial<string[]> {
    const initial = common.values[field.key];
    return 'mixed' in initial
      ? { mixed: initial.mixed.map(asList) }
      : { value: asList(initial.value) };
  }

  protected listState(key: string): RnfTriState<string[]> {
    return (this.states()[key] ?? this.untouched) as RnfTriState<string[]>;
  }

  protected textState(key: string): RnfTriState<string> {
    return (this.states()[key] ?? this.untouched) as RnfTriState<string>;
  }

  protected setState(key: string, state: RnfTriState<FieldDraft>): void {
    this.states.update((s) => ({ ...s, [key]: state }));
  }

  protected async save(): Promise<void> {
    const targets = this.data.targets;
    const ops = this.operations();
    this.saving.set(true);
    try {
      const result = await this.flow.run({
        title: 'Edit ' + targets.length + ' items',
        preview: () => this.adapter.apply(targets, ops, true),
        apply: (token) => this.adapter.apply(targets, ops, false, token),
      });
      if (result !== null) this.ref.close(result);
    } finally {
      this.saving.set(false);
    }
  }
}
