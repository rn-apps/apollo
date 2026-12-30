import { NgTemplateOutlet } from '@angular/common';
import {
  ChangeDetectionStrategy,
  Component,
  effect,
  input,
  output,
  signal,
  untracked,
} from '@angular/core';
import { problemMessage } from '@rn-forge/ng/core';
import {
  RnfControl,
  RnfField,
  RnfStateBlock,
  RnfStateHeading,
  RnfTriState,
  RnfTriStateField,
  RnfTriStateInitial,
} from '@rn-forge/ng-tailwind';
import { MOVES_FILE_HINT } from '../media/fields';
import { FieldDescriptor, MediaTarget, TagValue } from '../media/media';
import { SuggestChips } from '../media-editor/suggest-chips';
import {
  BulkAdapter,
  BulkCommon,
  BulkOperation,
  compileOperations,
  FieldDraft,
} from './bulk';

const asList = (v: TagValue): string[] => (Array.isArray(v) ? v : []);
const asText = (v: TagValue): string => (v === null ? '' : String(v));

/** The fields that edit many targets' tags at once; it emits the edits as operations. */
@Component({
  selector: 'app-bulk-form',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    NgTemplateOutlet,
    RnfControl,
    RnfField,
    RnfStateBlock,
    RnfStateHeading,
    RnfTriStateField,
    SuggestChips,
  ],
  host: { style: 'display: contents' },
  template: `
    @if (loadFailure(); as failure) {
      <rnf-state-block tone="danger" live="assertive">
        <h3 rnfStateHeading>Could not load the tags</h3>
        <p>{{ message(failure.error) }}</p>
      </rnf-state-block>
    }
    @if (common(); as c) {
      @let shown = groups(c);
      <div class="grid grid-cols-1 gap-y-3">
        @if (shown.missing.length > 0) {
          <fieldset class="grid grid-cols-1 gap-y-3">
            <legend class="font-semibold">Missing</legend>
            @for (entry of shown.missing; track entry.field.key) {
              <div>
                <ng-container
                  [ngTemplateOutlet]="control"
                  [ngTemplateOutletContext]="{
                    $implicit: entry.field,
                    common: c,
                    label: entry.field.label + ', missing on ' + entry.count,
                  }" />
                @if (entry.count < targets().length) {
                  <label class="flex items-center gap-2 pb-2">
                    <input
                      type="checkbox"
                      [checked]="!everywhere().has(entry.field.key)"
                      (change)="
                        setOnlyMissing(
                          entry.field.key,
                          $any($event.target).checked
                        )
                      " />
                    Only where missing
                  </label>
                }
              </div>
            }
          </fieldset>
        }
        @for (field of shown.others; track field.key) {
          <ng-container
            [ngTemplateOutlet]="control"
            [ngTemplateOutletContext]="{
              $implicit: field,
              common: c,
              label: field.label,
            }" />
        }
      </div>
    }
    <ng-template #control let-field let-c="common" let-label="label">
      <rnf-field
        [class]="movesFileHint"
        [label]="label"
        [hint]="field.affectsPath ? 'moves file' : undefined">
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
            <app-suggest-chips
              [facet]="field.facet ?? null"
              [values]="f.draft() ?? []"
              (valuesChange)="f.edit($event)" />
          </rnf-tri-state>
        } @else if (field.kind === 'boolean') {
          <rnf-tri-state
            #f
            [initial]="textInitial(c, field)"
            [state]="textState(field.key)"
            (stateChange)="setState(field.key, $event)"
            mixedLabel="Mixed"
            [clearLabel]="'Clear ' + field.label">
            <select
              rnfControl
              [value]="f.draft() ?? ''"
              (change)="f.edit($any($event.target).value)">
              <option value="">{{ f.placeholder() ?? '' }}</option>
              <option value="true">Yes</option>
              <option value="false">No</option>
            </select>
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
    </ng-template>
  `,
})
export class BulkForm {
  readonly targets = input.required<readonly MediaTarget[]>();
  readonly adapter = input.required<BulkAdapter>();
  /** The only fields to show, in order; unknown keys are skipped. All when undefined. */
  readonly fields = input<readonly string[] | undefined>(undefined);
  /** The compiled operations, after every edit. */
  readonly operations = output<BulkOperation[]>();

  protected readonly common = signal<BulkCommon | null>(null);
  protected readonly states = signal<
    Readonly<Record<string, RnfTriState<FieldDraft>>>
  >({});
  /** The missing fields whose "Only where missing" is off. */
  protected readonly everywhere = signal<ReadonlySet<string>>(new Set());
  protected readonly loadFailure = signal<{ error: unknown } | null>(null);
  protected readonly message = problemMessage;
  protected readonly movesFileHint = MOVES_FILE_HINT;
  protected readonly untouched: RnfTriState<FieldDraft> = {
    state: 'untouched',
  };

  protected readonly listBlank = (v: string[]): boolean => v.length === 0;
  protected readonly listEquals = (a: string[], b: string[]): boolean =>
    a.length === b.length && a.every((x, i) => x === b[i]);
  protected readonly listFormat = (v: string[]): string => v.join(', ');

  constructor() {
    // New targets start afresh; an answer for earlier ones is ignored.
    effect((onCleanup) => {
      const targets = this.targets();
      let current = true;
      onCleanup(() => (current = false));
      untracked(() => {
        this.common.set(null);
        this.loadFailure.set(null);
        this.states.set({});
        this.everywhere.set(new Set());
        this.operations.emit([]);
        void this.adapter()
          .common(targets)
          .then(
            (c) => {
              if (current) this.common.set(c);
            },
            (error: unknown) => {
              if (current) this.loadFailure.set({ error });
            },
          );
      });
    });
  }

  protected editable(common: BulkCommon): FieldDescriptor[] {
    const keys = this.fields();
    const fields = keys
      ? keys.flatMap((key) => common.fields.filter((f) => f.key === key))
      : common.fields;
    return fields.filter((f) => !f.readOnly);
  }

  /** The shown fields that some target lacks, in the API's order, and the rest. */
  protected groups(common: BulkCommon): {
    missing: { field: FieldDescriptor; count: number }[];
    others: FieldDescriptor[];
  } {
    const fields = this.editable(common);
    const missing = common.missing.flatMap(({ key, count }) => {
      const field = fields.find((f) => f.key === key);
      return field ? [{ field, count }] : [];
    });
    const keys = new Set(missing.map((m) => m.field.key));
    return { missing, others: fields.filter((f) => !keys.has(f.key)) };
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
    this.emit();
  }

  protected setOnlyMissing(key: string, only: boolean): void {
    this.everywhere.update((keys) => {
      const next = new Set(keys);
      if (only) next.delete(key);
      else next.add(key);
      return next;
    });
    this.emit();
  }

  private emit(): void {
    const common = this.common();
    const operations = compileOperations(
      common ? this.editable(common) : [],
      this.states(),
    );
    const targets = this.targets().length;
    // Only a field that some targets have can be limited to the others.
    const partly = new Set(
      common?.missing.filter((m) => m.count < targets).map((m) => m.key),
    );
    this.operations.emit(
      operations.map((op) =>
        op.op === 'set' &&
        partly.has(op.field) &&
        !this.everywhere().has(op.field)
          ? { ...op, onlyMissing: true }
          : op,
      ),
    );
  }
}
