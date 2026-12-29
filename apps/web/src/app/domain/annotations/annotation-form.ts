import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  input,
  linkedSignal,
  output,
} from '@angular/core';
import { toObservable, toSignal } from '@angular/core/rxjs-interop';
import { problemMessage } from '@rn-forge/ng/core';
import {
  RnfButton,
  RnfControl,
  RnfField,
  RnfStateBlock,
  RnfStateHeading,
} from '@rn-forge/ng-tailwind';
import { catchError, concat, from, map, of, switchMap } from 'rxjs';
import type { ArtistAnnotationOut, ArtistTypeName } from '../../api/client';
import { AnnotationsApi, AnnotationValues } from './annotations-api';

/** What an annotation is about. */
export interface AnnotationSubject {
  kind: 'artist';
  name: string;
}

export const ARTIST_TYPES: Readonly<Record<ArtistTypeName, string>> = {
  unknown: 'Unknown',
  solo: 'Solo',
  duo: 'Duo',
  band: 'Band',
  troupe: 'Troupe',
  orchestra: 'Orchestra',
};

/** The types whose name is never split. */
const GROUP_TYPES: readonly ArtistTypeName[] = [
  'band',
  'duo',
  'troupe',
  'orchestra',
];

const TEXT_FIELDS = [
  { key: 'sortName', label: 'Sort name', placeholder: '' },
  { key: 'born', label: 'Born', placeholder: 'Year or YYYY-MM-DD' },
  { key: 'died', label: 'Died', placeholder: 'Year or YYYY-MM-DD' },
  { key: 'country', label: 'Country', placeholder: '' },
] as const;

type TextKey = (typeof TEXT_FIELDS)[number]['key'] | 'notes';

interface Draft extends Record<TextKey, string> {
  artistType: ArtistTypeName;
  noSplit: boolean;
}

function toDraft(a: ArtistAnnotationOut): Draft {
  return {
    artistType: a.artistType,
    noSplit: a.noSplit,
    sortName: a.sortName ?? '',
    born: a.born ?? '',
    died: a.died ?? '',
    country: a.country ?? '',
    notes: a.notes ?? '',
  };
}

/** A draft as it is saved; `avatarPath` has no control, so the loaded one. */
function toValues(draft: Draft, loaded: ArtistAnnotationOut): AnnotationValues {
  const text = (value: string) => value.trim() || null;
  return {
    artistType: draft.artistType,
    noSplit: draft.noSplit || GROUP_TYPES.includes(draft.artistType),
    sortName: text(draft.sortName),
    born: text(draft.born),
    died: text(draft.died),
    country: text(draft.country),
    avatarPath: loaded.avatarPath,
    notes: text(draft.notes),
  };
}

type Shown = { loaded: ArtistAnnotationOut } | { error: unknown } | null;

/** The fields of one annotation; emits them when edited, and asks to delete it. */
@Component({
  selector: 'app-annotation-form',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RnfButton, RnfControl, RnfField, RnfStateBlock, RnfStateHeading],
  template: `
    @if (error(); as failure) {
      <rnf-state-block tone="danger" live="assertive">
        <h3 rnfStateHeading>Could not load the annotation</h3>
        <p>{{ message(failure.error) }}</p>
      </rnf-state-block>
    } @else if (draft(); as d) {
      <fieldset class="flex flex-col gap-3" [disabled]="disabled()">
        <rnf-field label="Type">
          <select
            rnfControl
            (change)="edit({ artistType: $any($event.target).value })">
            @for (type of types; track type[0]) {
              <option [value]="type[0]" [selected]="type[0] === d.artistType">
                {{ type[1] }}
              </option>
            }
          </select>
        </rnf-field>
        <rnf-field label="Never split this artist name">
          <input
            type="checkbox"
            [checked]="d.noSplit || group()"
            [disabled]="group()"
            (change)="edit({ noSplit: $any($event.target).checked })" />
        </rnf-field>
        @for (field of textFields; track field.key) {
          <rnf-field [label]="field.label">
            <input
              rnfControl
              [placeholder]="field.placeholder"
              [value]="d[field.key]"
              (input)="editText(field.key, $any($event.target).value)" />
          </rnf-field>
        }
        <rnf-field label="Notes">
          <textarea
            rnfControl
            rows="4"
            [value]="d.notes"
            (input)="editText('notes', $any($event.target).value)"></textarea>
        </rnf-field>
        @if (loaded()?.exists) {
          <button
            type="button"
            rnfButton
            class="self-start"
            (click)="remove.emit(loaded()!.key)">
            Delete annotation
          </button>
        }
      </fieldset>
    }
  `,
})
export class AnnotationForm {
  private readonly api = inject(AnnotationsApi);

  readonly subject = input.required<AnnotationSubject>();
  readonly disabled = input(false);
  /** A change loads the annotation again. */
  readonly version = input(0);

  /** The fields to store; null when equal to what was loaded. */
  readonly changed = output<AnnotationValues | null>();
  /** The key of the annotation to delete. */
  readonly remove = output<string>();

  protected readonly types = Object.entries(ARTIST_TYPES);
  protected readonly textFields = TEXT_FIELDS;
  protected readonly message = problemMessage;

  private readonly request = computed(() => ({
    name: this.subject().name,
    version: this.version(),
  }));

  private readonly shown = toSignal(
    toObservable(this.request).pipe(
      switchMap(({ name }) =>
        concat(
          of(null),
          from(this.api.getArtist(name)).pipe(
            map((loaded): Shown => ({ loaded })),
            catchError((error: unknown) => of({ error })),
          ),
        ),
      ),
    ),
    { initialValue: null as Shown },
  );

  protected readonly loaded = computed(() => {
    const shown = this.shown();
    return shown && 'loaded' in shown ? shown.loaded : null;
  });

  protected readonly error = computed(() => {
    const shown = this.shown();
    return shown && 'error' in shown ? shown : null;
  });

  protected readonly draft = linkedSignal(() => {
    const loaded = this.loaded();
    return loaded ? toDraft(loaded) : null;
  });

  protected readonly group = computed(() => {
    const draft = this.draft();
    return draft !== null && GROUP_TYPES.includes(draft.artistType);
  });

  protected editText(key: TextKey, value: string): void {
    this.edit({ [key]: value });
  }

  protected edit(change: Partial<Draft>): void {
    const loaded = this.loaded();
    const current = this.draft();
    if (!loaded || !current) return;
    const draft = { ...current, ...change };
    this.draft.set(draft);
    const values = toValues(draft, loaded);
    const same =
      JSON.stringify(values) ===
      JSON.stringify(toValues(toDraft(loaded), loaded));
    this.changed.emit(same ? null : values);
  }
}
