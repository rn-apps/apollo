import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  input,
  linkedSignal,
  output,
  signal,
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
import type { PlaylistDetailOut } from '../../api/client';
import { ExportPlaylist } from './export-playlist';
import { PlaylistChanges, PlaylistsApi } from './playlists-api';
import { checkQuery, NEEDS_QUERY, QueryCheck } from './query-check';

type Shown = { loaded: PlaylistDetailOut } | { error: unknown } | null;

/** The name of one playlist, and a smart one's query; emits edits, and asks to delete it. */
@Component({
  selector: 'app-playlist-form',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RnfButton, RnfControl, RnfField, RnfStateBlock, RnfStateHeading],
  template: `
    @if (error(); as failure) {
      <rnf-state-block tone="danger" live="assertive">
        <h3 rnfStateHeading>Could not load the playlist</h3>
        <p>{{ message(failure.error) }}</p>
      </rnf-state-block>
    } @else if (loaded()) {
      <fieldset class="flex flex-col gap-3" [disabled]="disabled()">
        <rnf-field label="Name">
          <input
            rnfControl
            [value]="name()"
            (input)="editName($any($event.target).value)" />
        </rnf-field>
        @if (smart()) {
          <rnf-field
            label="Smart query"
            hint="Use the same beets query syntax as Library search.">
            <input
              rnfControl
              class="font-data"
              [value]="query()"
              (input)="editQuery($any($event.target).value)" />
          </rnf-field>
          <button type="button" rnfButton class="self-start" (click)="check()">
            Validate
          </button>
          @if (shownCheck(); as result) {
            <p role="status">{{ result }}</p>
          }
        }
        <button
          type="button"
          rnfButton
          class="self-start"
          (click)="exportFile()">
          Export M3U8
        </button>
        <button
          type="button"
          rnfButton
          class="self-start"
          (click)="remove.emit()">
          Delete playlist
        </button>
      </fieldset>
    }
  `,
})
export class PlaylistForm {
  private readonly api = inject(PlaylistsApi);
  private readonly exporter = inject(ExportPlaylist);

  readonly playlistId = input.required<string>();
  readonly disabled = input(false);
  /** A change loads the playlist again. */
  readonly version = input(0);

  /** What was edited; null when nothing is, or a field is blank. */
  readonly changed = output<PlaylistChanges | null>();
  readonly remove = output<void>();

  protected readonly message = problemMessage;

  private readonly request = computed(() => ({
    id: this.playlistId(),
    version: this.version(),
  }));

  private readonly shown = toSignal(
    toObservable(this.request).pipe(
      switchMap(({ id }) =>
        concat(
          of(null),
          from(this.api.get(id)).pipe(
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

  protected readonly smart = computed(() => this.loaded()?.kind === 'smart');
  protected readonly name = linkedSignal(() => this.loaded()?.name ?? '');
  protected readonly query = linkedSignal(() => this.loaded()?.query ?? '');
  private readonly checked = signal<QueryCheck | null>(null);
  /** The missing-query notice, or the last check of the query as typed. */
  protected readonly shownCheck = computed(() => {
    const query = this.query().trim();
    if (query === '') return NEEDS_QUERY;
    const check = this.checked();
    return check?.query === query ? check.message : null;
  });

  protected editName(value: string): void {
    this.name.set(value);
    this.emit();
  }

  protected editQuery(value: string): void {
    this.query.set(value);
    this.emit();
  }

  protected async check(): Promise<void> {
    this.checked.set(await checkQuery(this.query().trim()));
  }

  protected exportFile(): void {
    void this.exporter.run(this.playlistId());
  }

  private emit(): void {
    const loaded = this.loaded();
    const name = this.name().trim();
    const query = this.query().trim();
    if (name === '' || (this.smart() && query === '')) {
      this.changed.emit(null);
      return;
    }
    const changes: PlaylistChanges = {
      ...(name !== loaded?.name && { name }),
      ...(this.smart() && query !== loaded?.query && { query }),
    };
    this.changed.emit(Object.keys(changes).length > 0 ? changes : null);
  }
}
