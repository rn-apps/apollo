import { NgTemplateOutlet } from '@angular/common';
import {
  ChangeDetectionStrategy,
  Component,
  computed,
  input,
  linkedSignal,
  output,
} from '@angular/core';
import { RnfControl, RnfField } from '@rn-forge/ng-tailwind';
import { splitArtists } from '../media/artists';
import {
  FieldDescriptor,
  MediaItem,
  MISSING_TAG,
  TagValues,
} from '../media/media';
import { ArtistField } from './artist-field';
import { SuggestChips } from './suggest-chips';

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

function sameArtists(a: string, b: string): boolean {
  const [x, y] = [splitArtists(a), splitArtists(b)];
  return sameList(x.main, y.main) && sameList(x.featured, y.featured);
}

/** The tags form: one control per field descriptor, missing tags first; emits the edited fields only. */
@Component({
  selector: 'app-media-tags-form',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [ArtistField, NgTemplateOutlet, RnfControl, RnfField, SuggestChips],
  template: `
    @if (groups().missing.length > 0) {
      <div role="group" aria-labelledby="media-tags-missing" class="pb-4">
        <h3 id="media-tags-missing" class="font-semibold">Missing</h3>
        @for (field of groups().missing; track field.key) {
          <ng-container
            [ngTemplateOutlet]="control"
            [ngTemplateOutletContext]="{ $implicit: field }" />
        }
      </div>
    }
    @for (field of groups().others; track field.key) {
      <ng-container
        [ngTemplateOutlet]="control"
        [ngTemplateOutletContext]="{ $implicit: field }" />
    }
    <ng-template #control let-field>
      @if (field.key === 'artist' && !field.readOnly) {
        <app-artist-field
          [value]="text(field)"
          (valueChange)="editArtist(field, $event)" />
      } @else {
        <rnf-field [label]="field.label">
          @if (field.readOnly) {
            <input rnfControl readonly [value]="shown(field)" />
          } @else if (field.kind === 'list') {
            <app-suggest-chips
              [facet]="field.facet ?? null"
              [values]="list(field)"
              (valuesChange)="edit(field, $event)" />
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
    </ng-template>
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

  /** From the item alone, so typing never moves a field. */
  protected readonly groups = computed(() => {
    const { fields, check } = this.item();
    const keys = new Set(
      check.issues.filter((i) => i.code === MISSING_TAG).map((i) => i.field),
    );
    const isMissing = (f: FieldDescriptor) => !f.readOnly && keys.has(f.key);
    return {
      missing: fields.filter(isMissing),
      others: fields.filter((f) => !isMissing(f)),
    };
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

  /** The tag keeps its own spelling until the names change. */
  protected editArtist(field: FieldDescriptor, value: string): void {
    const original = toDraft(field, this.item()) as string;
    this.edit(field, sameArtists(value, original) ? original : value);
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
