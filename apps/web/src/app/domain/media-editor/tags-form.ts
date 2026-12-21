import {
  ChangeDetectionStrategy,
  Component,
  input,
  linkedSignal,
  output,
} from '@angular/core';
import { RnfChipsInput, RnfControl, RnfField } from '@rn-forge/ng-tailwind';
import { FieldDescriptor, MediaItem, TagValues } from '../media/media';

type Draft = string | string[] | boolean;

function toDraft(field: FieldDescriptor, item: MediaItem): Draft {
  const value = item.tags[field.key] ?? null;
  if (field.kind === 'boolean') return value === true;
  if (field.kind === 'list') return Array.isArray(value) ? [...value] : [];
  return value === null ? '' : String(value);
}

function sameList(a: string[], b: string[]): boolean {
  return a.length === b.length && a.every((v, i) => v === b[i]);
}

/** The tags form: one control per field descriptor; emits the edited fields only. */
@Component({
  selector: 'app-media-tags-form',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RnfChipsInput, RnfControl, RnfField],
  template: `
    @for (field of item().fields; track field.key) {
      <rnf-field [label]="field.label">
        @if (field.readOnly) {
          <input rnfControl readonly [value]="shown(field)" />
        } @else if (field.kind === 'list') {
          <rnf-chips-input
            [values]="list(field)"
            (valuesChange)="edit(field, [...$event])"
            removeLabel="Remove" />
        } @else if (field.kind === 'boolean') {
          <input
            type="checkbox"
            [checked]="checked(field)"
            (change)="edit(field, $any($event.target).checked)" />
        } @else {
          <input
            rnfControl
            [value]="text(field)"
            (input)="edit(field, $any($event.target).value)" />
        }
      </rnf-field>
    }
  `,
})
export class MediaTagsForm {
  readonly item = input.required<MediaItem>();
  /** The fields whose draft differs from the item, converted back. */
  readonly changes = output<TagValues>();

  private readonly drafts = linkedSignal<MediaItem, Record<string, Draft>>({
    source: this.item,
    computation: (item) =>
      Object.fromEntries(item.fields.map((f) => [f.key, toDraft(f, item)])),
  });

  protected text(field: FieldDescriptor): string {
    return this.drafts()[field.key] as string;
  }

  protected list(field: FieldDescriptor): string[] {
    return this.drafts()[field.key] as string[];
  }

  protected checked(field: FieldDescriptor): boolean {
    return this.drafts()[field.key] === true;
  }

  protected shown(field: FieldDescriptor): string {
    const draft = this.drafts()[field.key];
    if (typeof draft === 'boolean') return draft ? 'Yes' : 'No';
    return Array.isArray(draft) ? draft.join(', ') : draft;
  }

  protected edit(field: FieldDescriptor, value: Draft): void {
    this.drafts.update((d) => ({ ...d, [field.key]: value }));
    this.changes.emit(this.diff());
  }

  private diff(): TagValues {
    const item = this.item();
    const drafts = this.drafts();
    const out: TagValues = {};
    for (const field of item.fields) {
      if (field.readOnly) continue;
      const draft = drafts[field.key];
      const original = toDraft(field, item);
      if (typeof draft === 'boolean') {
        if (draft !== original) out[field.key] = draft;
      } else if (Array.isArray(draft)) {
        if (!sameList(draft, original as string[])) out[field.key] = draft;
      } else if (draft !== original) {
        if (field.kind === 'number') {
          const n = draft === '' ? null : Number(draft);
          if (n === null || Number.isFinite(n)) out[field.key] = n;
        } else {
          out[field.key] = draft === '' ? null : draft;
        }
      }
    }
    return out;
  }
}
