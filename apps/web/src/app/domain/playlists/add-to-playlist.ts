import { DIALOG_DATA, DialogRef } from '@angular/cdk/dialog';
import {
  ChangeDetectionStrategy,
  Component,
  inject,
  Injectable,
  signal,
} from '@angular/core';
import { injectInvalidation, problemMessage } from '@rn-forge/ng/core';
import {
  RnfButton,
  RnfControl,
  RnfField,
  RnfModal,
  RnfModalActions,
  RnfModals,
  RnfModalTitle,
  RnfToasts,
} from '@rn-forge/ng-tailwind';
import { firstValueFrom } from 'rxjs';
import type { PlaylistOut } from '../../api/client';
import { counted } from '../../core/format';
import type { ApolloKey } from '../../core/live/invalidation-keys';
import { DryRunFlow } from '../dry-run/dry-run-flow';
import { PlaylistsApi } from './playlists-api';

interface AddToPlaylistData {
  count: number;
  /** The playlists tracks can be added to. */
  playlists: readonly PlaylistOut[];
}

/** Asks which playlist to add to; closes with its id, or with null. */
@Component({
  selector: 'app-add-to-playlist-dialog',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    RnfButton,
    RnfControl,
    RnfField,
    RnfModal,
    RnfModalActions,
    RnfModalTitle,
  ],
  template: `
    <rnf-modal>
      <h2 rnfModalTitle>{{ title }}</h2>
      @if (data.playlists.length > 0) {
        <rnf-field label="Playlist">
          <select
            rnfControl
            cdkFocusInitial
            class="w-full"
            (change)="chosen.set($any($event.target).value)">
            @for (playlist of data.playlists; track playlist.id) {
              <option
                [value]="playlist.id"
                [selected]="playlist.id === chosen()">
                {{ playlist.name }}
              </option>
            }
          </select>
        </rnf-field>
      } @else {
        <p>No manual playlists yet. Create one from Playlists first.</p>
      }
      <div rnfModalActions class="flex gap-2">
        <button type="button" rnfButton (click)="ref.close(null)">
          Cancel
        </button>
        <button
          type="button"
          rnfButton
          variant="primary"
          [disabled]="chosen() === null"
          (click)="ref.close(chosen())">
          Add
        </button>
      </div>
    </rnf-modal>
  `,
})
export class AddToPlaylistDialog {
  protected readonly ref = inject<DialogRef<string | null>>(DialogRef);
  protected readonly data = inject<AddToPlaylistData>(DIALOG_DATA);
  protected readonly title = `Add ${counted(this.data.count, 'track')} to a playlist`;
  protected readonly chosen = signal(this.data.playlists[0]?.id ?? null);
}

/** Asks for a manual playlist, then previews, confirms and applies the add. */
@Injectable({ providedIn: 'root' })
export class AddToPlaylist {
  private readonly api = inject(PlaylistsApi);
  private readonly modals = inject(RnfModals);
  private readonly toasts = inject(RnfToasts);
  private readonly flow = inject(DryRunFlow);
  private readonly invalidation = injectInvalidation<ApolloKey>();

  async run(ids: number[]): Promise<void> {
    try {
      const playlists = (await this.api.list()).filter(
        (p) => p.kind === 'static',
      );
      const ref = this.modals.open<
        AddToPlaylistDialog,
        AddToPlaylistData,
        string | null
      >(AddToPlaylistDialog, {
        size: 'dialog',
        data: { count: ids.length, playlists },
      });
      const id = await firstValueFrom(ref.closed, { defaultValue: null });
      if (!id) return;
      const result = await this.flow.run({
        title: 'Add to playlist',
        preview: () => this.api.addTracks(id, ids),
        apply: (token) => this.api.addTracks(id, ids, token),
      });
      if (result !== null) {
        this.invalidation.invalidate('playlists', 'audit');
      }
    } catch (error) {
      this.toasts.show({ message: problemMessage(error), tone: 'danger' });
    }
  }
}
