import { NgTemplateOutlet } from '@angular/common';
import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  input,
  linkedSignal,
  output,
} from '@angular/core';
import { RnfControl, RnfField } from '@rn-forge/ng-tailwind';
import { Viewport } from '../../core/viewport';
import { splitArtists } from '../media/artists';
import { MOVES_FILE_HINT } from '../media/fields';
import {
  FieldDescriptor,
  MediaItem,
  MISSING_TAG,
  TagValues,
} from '../media/media';
import { ArtistField } from './artist-field';
import { SuggestChips } from './suggest-chips';

type Draft = string | string[] | boolean;

/** The API's field groups, in the order shown. */
const GROUPS = [
  { id: 'identity', heading: 'Identity' },
  { id: 'credits', heading: 'Credits' },
  { id: 'release', heading: 'Release' },
  { id: 'classification', heading: 'Classification' },
  { id: 'content', heading: 'Content' },
];

/** The fields that take both columns. */
const SPANNING = ['artist', 'composers', 'lyricists', 'genres'];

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

/** The tags form: one control per field descriptor, missing tags first and the rest by group; emits the edited fields only. */
@Component({
  selector: 'app-media-tags-form',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [ArtistField, NgTemplateOutlet, RnfControl, RnfField, SuggestChips],
  template: `
    @for (section of sections(); track section.id) {
      <div
        class="pb-4"
        [attr.role]="section.heading ? 'group' : null"
        [attr.aria-labelledby]="
          section.heading ? 'media-tags-' + section.id : null
        ">
        @if (section.heading) {
          <h3 [id]="'media-tags-' + section.id" class="font-semibold">
            {{ section.heading }}
          </h3>
        }
        <div [class]="grid()">
          @for (field of section.fields; track field.key) {
            <ng-container
              [ngTemplateOutlet]="control"
              [ngTemplateOutletContext]="{ $implicit: field }" />
          }
        </div>
      </div>
    }
    <ng-template #control let-field>
      @if (field.key === 'artist' && !field.readOnly) {
        <app-artist-field
          [value]="text(field)"
          (valueChange)="editArtist(field, $event)" />
      } @else {
        <rnf-field
          [class]="movesFileHint"
          [class.col-span-full]="spans(field)"
          [label]="field.label"
          [hint]="field.affectsPath ? 'moves file' : undefined">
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

  private readonly viewport = inject(Viewport);
  protected readonly grid = computed(
    () =>
      `grid gap-x-4 gap-y-3 ${this.viewport.layout() === 'tabs' ? 'grid-cols-1' : 'grid-cols-2'}`,
  );
  protected readonly movesFileHint = MOVES_FILE_HINT;

  /** From the item alone, so typing never moves a field. */
  protected readonly sections = computed(() => {
    const { fields, check } = this.item();
    const keys = new Set(
      check.issues.filter((i) => i.code === MISSING_TAG).map((i) => i.field),
    );
    const isMissing = (f: FieldDescriptor) => !f.readOnly && keys.has(f.key);
    const others = fields.filter((f) => !isMissing(f));
    return [
      {
        id: 'missing',
        heading: 'Missing',
        fields: fields.filter(isMissing),
      },
      ...GROUPS.map(({ id, heading }) => ({
        id,
        heading,
        fields: others.filter((f) => f.group === id),
      })),
      {
        id: 'ungrouped',
        heading: null,
        fields: others.filter((f) => !GROUPS.some((g) => g.id === f.group)),
      },
    ].filter((section) => section.fields.length > 0);
  });

  protected spans(field: FieldDescriptor): boolean {
    return SPANNING.includes(field.key);
  }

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
