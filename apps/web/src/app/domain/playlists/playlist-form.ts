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
import type { PlaylistDetailOut } from '../../api/client';
import { PlaylistsApi } from './playlists-api';

type Shown = { loaded: PlaylistDetailOut } | { error: unknown } | null;

/** The name of one playlist; emits it when edited, and asks to delete it. */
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
            (input)="edit($any($event.target).value)" />
        </rnf-field>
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

  readonly playlistId = input.required<string>();
  readonly disabled = input(false);
  /** A change loads the playlist again. */
  readonly version = input(0);

  /** The new name; null when unchanged or blank. */
  readonly changed = output<{ name: string } | null>();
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

  protected readonly name = linkedSignal(() => this.loaded()?.name ?? '');

  protected edit(value: string): void {
    this.name.set(value);
    const name = value.trim();
    this.changed.emit(
      name === '' || name === this.loaded()?.name ? null : { name },
    );
  }
}
