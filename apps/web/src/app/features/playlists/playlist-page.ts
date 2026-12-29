import {
  ChangeDetectionStrategy,
  Component,
  computed,
  effect,
  inject,
  signal,
  untracked,
} from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute, RouterLink } from '@angular/router';
import {
  hasProblemType,
  injectInvalidation,
  problemMessage,
} from '@rn-forge/ng/core';
import {
  RnfButton,
  RnfStateActions,
  RnfStateBlock,
  RnfStateHeading,
  RnfToasts,
} from '@rn-forge/ng-tailwind';
import { map } from 'rxjs';
import type { PlaylistDetailOut } from '../../api/client';
import { counted, grouped } from '../../core/format';
import type { ApolloKey } from '../../core/live/invalidation-keys';
import { DryRunFlow } from '../../domain/dry-run/dry-run-flow';
import { MediaEditor } from '../../domain/media-editor/media-editor';
import { MediaTarget } from '../../domain/media/media';
import { ExportPlaylist } from '../../domain/playlists/export-playlist';
import { PlaylistsApi } from '../../domain/playlists/playlists-api';
import {
  StandardAction,
  Workspace,
  WorkspaceAction,
  WorkspaceEmptyLink,
} from '../../domain/workspace/workspace';
import { PageHero } from '../../shell/page-hero';
import { playlistTracksSource } from './playlist-tracks-source';

/** One playlist: its header, then its tracks in the workspace grid. */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    PageHero,
    RnfButton,
    RnfStateActions,
    RnfStateBlock,
    RnfStateHeading,
    RouterLink,
    Workspace,
  ],
  selector: 'app-playlist-page',
  host: { class: 'flex h-full min-h-0 flex-col' },
  template: `
    <app-page-hero
      [title]="playlist()?.name ?? 'Playlist'"
      [context]="{ playlistName: playlist()?.name }">
      @if (playlist(); as p) {
        <span heroMeta data-testid="playlist-meta">{{ meta(p) }}</span>
      }
      <div heroActions>
        @if (playlist()) {
          <button type="button" rnfButton (click)="exportFile()">
            Export M3U8
          </button>
          <button type="button" rnfButton (click)="edit()">
            Edit playlist
          </button>
        }
      </div>
    </app-page-hero>
    <div class="flex min-h-0 flex-1 flex-col px-4 py-4 md:px-8 md:py-5">
      @if (playlist()) {
        <!-- The workspace never refetches on a new source, so rebuild it. -->
        @for (id of [id()]; track id) {
          <app-workspace
            class="min-h-0 flex-1"
            [source]="source()"
            columns="playlist"
            searchPlaceholder="Search within this view…"
            [emptyText]="
              smart()
                ? 'No tracks match this query'
                : 'No tracks in this playlist.'
            "
            [emptyHint]="
              smart()
                ? null
                : 'Use Add to playlist on Songs, Search or any track list.'
            "
            [emptyLink]="smart() ? null : emptyLink"
            [hiddenActions]="hiddenActions"
            [bulkActions]="smart() ? noActions : actions" />
        }
      }
      @if (error() !== null) {
        @if (notFound()) {
          <rnf-state-block>
            <h2 rnfStateHeading>This playlist no longer exists</h2>
            <div rnfStateActions>
              <a rnfButton routerLink="/playlists">All playlists</a>
            </div>
          </rnf-state-block>
        } @else {
          <rnf-state-block tone="danger" live="assertive">
            <h2 rnfStateHeading>Could not load</h2>
            <p data-testid="playlist-error">{{ message(error()) }}</p>
          </rnf-state-block>
        }
      }
    </div>
  `,
})
export class PlaylistPage {
  private readonly editor = inject(MediaEditor);
  private readonly exporter = inject(ExportPlaylist);
  private readonly api = inject(PlaylistsApi);
  private readonly flow = inject(DryRunFlow);
  private readonly toasts = inject(RnfToasts);
  private readonly invalidation = injectInvalidation<ApolloKey>();
  protected readonly id = toSignal(
    inject(ActivatedRoute).paramMap.pipe(map((p) => p.get('id') ?? '')),
    { requireSync: true },
  );
  protected readonly playlist = signal<PlaylistDetailOut | null>(null);
  protected readonly error = signal<unknown>(null);
  protected readonly notFound = computed(() =>
    hasProblemType(this.error(), '/problems/not-found'),
  );
  protected readonly message = problemMessage;
  protected readonly source = computed(() => playlistTracksSource(this.id()));
  protected readonly smart = computed(() => this.playlist()?.kind === 'smart');
  protected readonly hiddenActions: readonly StandardAction[] = [
    'save-playlist',
  ];
  protected readonly noActions: readonly WorkspaceAction[] = [];
  protected readonly emptyLink: WorkspaceEmptyLink = {
    label: 'Search the library',
    href: '/searches',
  };
  protected readonly actions: readonly WorkspaceAction[] = [
    {
      id: 'remove-from-playlist',
      label: (count) => `Remove ${grouped(count)} from playlist`,
      variant: 'danger',
      capability: () => ({ available: true }),
      run: (targets) => void this.remove(targets),
    },
  ];
  /** The number of the last fetch started; only it may answer. */
  private last = 0;

  constructor() {
    // A library edit can change what a smart playlist holds.
    const version = computed(
      () =>
        this.invalidation.version('playlists') +
        this.invalidation.version('tracks'),
    );
    let shown: string | null = null;
    effect(() => {
      const id = this.id();
      version();
      untracked(() => {
        if (id !== shown) {
          this.playlist.set(null);
          this.error.set(null);
        }
        shown = id;
        void this.fetch(id);
      });
    });
  }

  protected edit(): void {
    void this.editor.open({ kind: 'playlist', id: this.id() });
  }

  protected exportFile(): void {
    void this.exporter.run(this.id());
  }

  protected meta(playlist: PlaylistDetailOut): string {
    const kind = playlist.kind === 'smart' ? 'Smart' : 'Manual';
    return `${kind} playlist · ${counted(playlist.trackCount, 'track')}`;
  }

  private async fetch(id: string): Promise<void> {
    const call = ++this.last;
    try {
      const playlist = await this.api.get(id);
      if (call !== this.last) return;
      this.error.set(null);
      this.playlist.set(playlist);
    } catch (error) {
      if (call !== this.last) return;
      this.playlist.set(null);
      this.error.set(error);
    }
  }

  private async remove(targets: readonly MediaTarget[]): Promise<void> {
    const id = this.id();
    const ids = targets.flatMap((t) => (t.kind === 'track' ? [t.id] : []));
    try {
      const result = await this.flow.run({
        title: 'Remove from playlist',
        preview: () => this.api.removeTracks(id, ids),
        apply: (token) => this.api.removeTracks(id, ids, token),
      });
      if (result !== null) {
        this.invalidation.invalidate('playlists', 'audit');
      }
    } catch (error) {
      this.toasts.show({ message: problemMessage(error), tone: 'danger' });
    }
  }
}
