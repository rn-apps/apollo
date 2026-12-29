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
import type {
  AlbumAnnotationOut,
  ArtistAnnotationOut,
  ArtistTypeName,
} from '../../api/client';
import {
  AlbumAnnotationValues,
  AnnotationsApi,
  AnnotationValues,
} from './annotations-api';

/** What an annotation is about. */
export type AnnotationSubject =
  | { kind: 'artist'; name: string }
  | { kind: 'album'; key: string; albumartist: string; album: string };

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

const ARTIST_FIELDS = [
  { key: 'sortName', label: 'Sort name', placeholder: '' },
  { key: 'born', label: 'Born', placeholder: 'Year or YYYY-MM-DD' },
  { key: 'died', label: 'Died', placeholder: 'Year or YYYY-MM-DD' },
  { key: 'country', label: 'Country', placeholder: '' },
] as const;

const ALBUM_FIELDS = [
  { key: 'edition', label: 'Edition', placeholder: '' },
  { key: 'catalogNumber', label: 'Catalogue number', placeholder: '' },
  { key: 'purchasedAt', label: 'Purchased', placeholder: 'Year or YYYY-MM-DD' },
] as const;

type TextKey =
  | (typeof ARTIST_FIELDS)[number]['key']
  | (typeof ALBUM_FIELDS)[number]['key']
  | 'notes';

type Loaded = ArtistAnnotationOut | AlbumAnnotationOut;

interface Draft extends Record<TextKey, string> {
  artistType: ArtistTypeName;
  noSplit: boolean;
}

/** A draft of either kind; the other kind's fields stay blank. */
function toDraft(a: Loaded): Draft {
  const artist = 'albumKey' in a ? null : a;
  const album = 'albumKey' in a ? a : null;
  return {
    artistType: artist?.artistType ?? 'unknown',
    noSplit: artist?.noSplit ?? false,
    sortName: artist?.sortName ?? '',
    born: artist?.born ?? '',
    died: artist?.died ?? '',
    country: artist?.country ?? '',
    edition: album?.edition ?? '',
    catalogNumber: album?.catalogNumber ?? '',
    purchasedAt: album?.purchasedAt ?? '',
    notes: a.notes ?? '',
  };
}

/** A draft as it is saved; `avatarPath` has no control, so the loaded one. */
function toValues(
  subject: AnnotationSubject,
  draft: Draft,
  loaded: Loaded,
): AnnotationValues | AlbumAnnotationValues {
  const text = (value: string) => value.trim() || null;
  if (subject.kind === 'album') {
    return {
      albumartist: subject.albumartist,
      album: subject.album,
      edition: text(draft.edition),
      catalogNumber: text(draft.catalogNumber),
      purchasedAt: text(draft.purchasedAt),
      notes: text(draft.notes),
    };
  }
  return {
    artistType: draft.artistType,
    noSplit: draft.noSplit || GROUP_TYPES.includes(draft.artistType),
    sortName: text(draft.sortName),
    born: text(draft.born),
    died: text(draft.died),
    country: text(draft.country),
    avatarPath: (loaded as ArtistAnnotationOut).avatarPath,
    notes: text(draft.notes),
  };
}

type Shown = { loaded: Loaded } | { error: unknown } | null;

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
        @if (subject().kind === 'artist') {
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
        }
        @for (field of textFields(); track field.key) {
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
            (click)="remove.emit(key())">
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
  readonly changed = output<AnnotationValues | AlbumAnnotationValues | null>();
  /** The key of the annotation to delete. */
  readonly remove = output<string>();

  protected readonly types = Object.entries(ARTIST_TYPES);
  protected readonly textFields = computed(() =>
    this.subject().kind === 'artist' ? ARTIST_FIELDS : ALBUM_FIELDS,
  );
  protected readonly message = problemMessage;

  private readonly request = computed(() => ({
    subject: this.subject(),
    version: this.version(),
  }));

  private readonly shown = toSignal(
    toObservable(this.request).pipe(
      switchMap(({ subject }) =>
        concat(
          of(null),
          from(
            subject.kind === 'artist'
              ? this.api.getArtist(subject.name)
              : this.api.getAlbum(subject.key),
          ).pipe(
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

  /** The stored key, which a delete takes. */
  protected readonly key = computed(() => {
    const loaded = this.loaded();
    if (!loaded) return '';
    return 'albumKey' in loaded ? loaded.albumKey : loaded.key;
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
    const subject = this.subject();
    const values = toValues(subject, draft, loaded);
    const same =
      JSON.stringify(values) ===
      JSON.stringify(toValues(subject, toDraft(loaded), loaded));
    this.changed.emit(same ? null : values);
  }
}
