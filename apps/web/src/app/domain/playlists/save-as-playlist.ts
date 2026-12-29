import { DIALOG_DATA, DialogRef } from '@angular/cdk/dialog';
import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  Injectable,
  signal,
} from '@angular/core';
import { Router } from '@angular/router';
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
import { grouped } from '../../core/format';
import type { ApolloKey } from '../../core/live/invalidation-keys';
import { DryRunFlow } from '../dry-run/dry-run-flow';
import type { ExactFilters, MediaListSource } from '../workspace/media-list';
import { PlaylistDraft, PlaylistsApi } from './playlists-api';

/** Rows asked for per page of a snapshot; the API's largest page. */
const SNAPSHOT_PAGE_SIZE = 500;

/** The track list to save, as it is shown now. */
export interface SaveAsPlaylistRequest {
  source: MediaListSource;
  query: string;
  sort: string;
  exact: ExactFilters;
  /** The number of tracks matching. */
  count: number;
}

interface SaveAsPlaylistData {
  count: number;
  query: string;
  /** Whether the list can be kept as a query. */
  storable: boolean;
}

interface SaveAsPlaylistChoice {
  name: string;
  kind: 'static' | 'smart';
}

/** Asks for a name and a kind; closes with them, or with null. */
@Component({
  selector: 'app-save-as-playlist-dialog',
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
      <h2 rnfModalTitle>Save as playlist</h2>
      <form
        id="save-as-playlist-form"
        class="flex flex-col gap-3"
        (submit)="save($event)">
        <rnf-field label="Name">
          <input
            rnfControl
            cdkFocusInitial
            class="w-full"
            [value]="name()"
            (input)="name.set($any($event.target).value)" />
        </rnf-field>
        <fieldset class="flex flex-col gap-2">
          <legend>Kind</legend>
          <label class="flex items-start gap-2">
            <input
              type="radio"
              name="kind"
              [checked]="kind() === 'static'"
              (change)="kind.set('static')" />
            <span
              >Manual — a snapshot of the {{ count }} tracks matching now</span
            >
          </label>
          <label class="flex items-start gap-2">
            <input
              type="radio"
              name="kind"
              [disabled]="!data.storable"
              [attr.aria-describedby]="
                data.storable ? null : 'save-as-playlist-reason'
              "
              [checked]="kind() === 'smart'"
              (change)="kind.set('smart')" />
            <span
              >Smart — re-evaluates {{ data.query }} each time it is
              opened</span
            >
          </label>
          @if (!data.storable) {
            <p id="save-as-playlist-reason" class="text-sm text-muted">
              Only a search of the whole library can be kept as a query
            </p>
          }
        </fieldset>
      </form>
      <div rnfModalActions class="flex gap-2">
        <button type="button" rnfButton (click)="ref.close(null)">
          Cancel
        </button>
        <button
          type="submit"
          form="save-as-playlist-form"
          rnfButton
          variant="primary"
          [disabled]="blank()">
          Create
        </button>
      </div>
    </rnf-modal>
  `,
})
export class SaveAsPlaylistDialog {
  protected readonly ref =
    inject<DialogRef<SaveAsPlaylistChoice | null>>(DialogRef);
  protected readonly data = inject<SaveAsPlaylistData>(DIALOG_DATA);
  protected readonly count = grouped(this.data.count);
  protected readonly name = signal('');
  protected readonly kind = signal<'static' | 'smart'>('static');
  protected readonly blank = computed(() => this.name().trim() === '');

  protected save(event: Event): void {
    event.preventDefault();
    if (this.blank()) return;
    this.ref.close({ name: this.name().trim(), kind: this.kind() });
  }
}

/** Saves a track list as a playlist: a snapshot of its tracks, or its query. */
@Injectable({ providedIn: 'root' })
export class SaveAsPlaylist {
  private readonly api = inject(PlaylistsApi);
  private readonly modals = inject(RnfModals);
  private readonly toasts = inject(RnfToasts);
  private readonly flow = inject(DryRunFlow);
  private readonly router = inject(Router);
  private readonly invalidation = injectInvalidation<ApolloKey>();

  async run(request: SaveAsPlaylistRequest): Promise<void> {
    const { source, query, exact, count } = request;
    const storable =
      !!source.storesQuery &&
      query !== '' &&
      !Object.values(exact).some((value) => value);
    const ref = this.modals.open<
      SaveAsPlaylistDialog,
      SaveAsPlaylistData,
      SaveAsPlaylistChoice | null
    >(SaveAsPlaylistDialog, {
      size: 'dialog',
      data: { count, query, storable },
    });
    const choice = await firstValueFrom(ref.closed, { defaultValue: null });
    if (!choice) return;
    try {
      const draft: PlaylistDraft =
        choice.kind === 'smart'
          ? { ...choice, query }
          : { ...choice, ids: await this.snapshot(request) };
      let id = '';
      const result = await this.flow.run({
        title: 'Save as playlist',
        preview: () => this.api.create(draft),
        apply: async (token) => {
          const applied = await this.api.create(draft, token);
          id = applied.playlistId;
          return applied;
        },
      });
      if (result === null) return;
      this.invalidation.invalidate('playlists', 'audit');
      this.toasts.show({
        message: `Saved ${draft.name}`,
        tone: 'success',
        action: {
          label: 'Open',
          run: () => void this.router.navigate(['/playlists', id]),
        },
      });
    } catch (error) {
      this.toasts.show({ message: problemMessage(error), tone: 'danger' });
    }
  }

  /** Every matching track's id, loaded or not, in the list's order. */
  private async snapshot(request: SaveAsPlaylistRequest): Promise<number[]> {
    const { source, query, sort, exact } = request;
    const ids: number[] = [];
    let token: string | null = null;
    do {
      const page = await source.fetch(
        token,
        SNAPSHOT_PAGE_SIZE,
        query,
        sort,
        exact,
      );
      for (const { target } of page.items) {
        if (target.kind === 'track') ids.push(target.id);
      }
      token = page.nextPageToken ?? null;
    } while (token !== null);
    return ids;
  }
}
