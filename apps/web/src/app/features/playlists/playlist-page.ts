import {
  ChangeDetectionStrategy,
  Component,
  computed,
  effect,
  inject,
  linkedSignal,
  signal,
  untracked,
  viewChild,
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
import { urlState } from '../../core/url-state';
import { DryRunFlow, DryRunRequest } from '../../domain/dry-run/dry-run-flow';
import { MediaEditor } from '../../domain/media-editor/media-editor';
import { Capability, MediaTarget } from '../../domain/media/media';
import { ExportPlaylist } from '../../domain/playlists/export-playlist';
import { PlaylistsApi } from '../../domain/playlists/playlists-api';
import {
  StandardAction,
  Workspace,
  WorkspaceAction,
  WorkspaceEmptyLink,
} from '../../domain/workspace/workspace';
import { PageHero } from '../../shell/page-hero';
import { moveOne, toBottom, toTop } from './order';
import { playlistTracksSource } from './playlist-tracks-source';

const UNSAVED = 'Save or discard the new order first';
const FILTERED = 'Clear the search and sort to reorder';

/** The track ids among the targets. */
const trackIds = (targets: readonly MediaTarget[]) =>
  targets.flatMap((t) => (t.kind === 'track' ? [t.id] : []));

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
        @if (pending()) {
          <button type="button" rnfButton variant="primary" (click)="save()">
            Save order
          </button>
          <button type="button" rnfButton (click)="discard()">
            Discard order
          </button>
        }
        @if (playlist()) {
          <button
            type="button"
            rnfButton
            [disabled]="!!pending()"
            [title]="pending() ? unsaved : ''"
            (click)="exportFile()">
            Export M3U8
          </button>
          <button type="button" rnfButton (click)="edit()">
            Edit playlist
          </button>
          <button
            type="button"
            rnfButton
            [disabled]="!!sendBlocked()"
            [title]="sendBlocked() ?? ''"
            (click)="send()">
            Send to Music.app
          </button>
        }
      </div>
    </app-page-hero>
    <div class="flex min-h-0 flex-1 flex-col px-4 py-4 md:px-8 md:py-5">
      @if (pushed(); as result) {
        <rnf-state-block
          [tone]="result.refused ? 'danger' : 'neutral'"
          live="polite">
          <p data-testid="push-result">{{ result.text }}</p>
        </rnf-state-block>
      }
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
            [bulkActions]="smart() ? noActions : actions"
            [reorderable]="movable()"
            (rowMoved)="moved($event)"
            (reloaded)="pending.set(null)" />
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
  private readonly url = urlState();
  private readonly workspace = viewChild(Workspace);
  /** The loaded rows start `ids` only while no search or sort applies. */
  protected readonly movable = computed(
    () =>
      this.playlist()?.kind === 'static' && !this.url.q() && !this.url.sort(),
  );
  /** The order shown but not saved; null when it is the saved one. */
  protected readonly pending = signal<number[] | null>(null);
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
      id: 'move-to-top',
      label: 'Move to top',
      capability: () => this.moveCapability(),
      run: (targets) => void this.moveTo('Move to top', toTop, targets),
    },
    {
      id: 'move-to-bottom',
      label: 'Move to bottom',
      capability: () => this.moveCapability(),
      run: (targets) => void this.moveTo('Move to bottom', toBottom, targets),
    },
    {
      id: 'remove-from-playlist',
      label: (count) => `Remove ${grouped(count)} from playlist`,
      variant: 'danger',
      capability: () =>
        this.pending()
          ? { available: false, reason: UNSAVED }
          : { available: true },
      run: (targets) => void this.remove(targets),
    },
  ];
  protected readonly unsaved = UNSAVED;
  /** Why the playlist cannot be sent now; null when it can. */
  protected readonly sendBlocked = computed(() => {
    if (this.pending()) return UNSAVED;
    return this.playlist()?.trackCount ? null : 'The playlist has no tracks';
  });
  /** What the last push of the shown playlist did. */
  protected readonly pushed = linkedSignal<
    string,
    { text: string; refused?: boolean } | null
  >({ source: () => this.id(), computation: () => null });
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
      this.url.q();
      this.url.sort();
      untracked(() => this.pending.set(null));
    });
    effect(() => {
      const id = this.id();
      version();
      untracked(() => {
        if (id !== shown) {
          this.playlist.set(null);
          this.error.set(null);
          this.pending.set(null);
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

  protected async send(): Promise<void> {
    const id = this.id();
    let text = '';
    try {
      const result = await this.flow.run({
        title: 'Send to Music.app',
        notice:
          'This writes to Music.app only and cannot be undone from apollo. No library file is changed.',
        undo: false,
        preview: () => this.api.push(id),
        apply: async (token) => {
          const out = await this.api.push(id, token);
          text = out.unmatched
            ? `Sent ${out.sent} track(s); Music.app matched ${out.added}. ${out.unmatched} could not be matched — they may not be in its library.`
            : `Sent ${out.sent} track(s) to “${out.playlist}” in Music.app.`;
          return out;
        },
      });
      if (result === null) return;
      this.invalidation.invalidate('playlists', 'audit');
      if (id === this.id()) this.pushed.set({ text });
    } catch (error) {
      if (!hasProblemType(error, '/problems/music-app-failed')) {
        this.toasts.show({ message: problemMessage(error), tone: 'danger' });
      } else if (id === this.id()) {
        this.pushed.set({
          text: `Music.app refused the push: ${problemMessage(error)}`,
          refused: true,
        });
      }
    }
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
      // The same order again is no reason to drop the pending one.
      if (playlist.ids.join() !== this.playlist()?.ids.join()) {
        this.pending.set(null);
      }
      this.playlist.set(playlist);
    } catch (error) {
      if (call !== this.last) return;
      this.playlist.set(null);
      this.error.set(error);
    }
  }

  protected moved({ from, to }: { from: number; to: number }): void {
    const ids = this.playlist()!.ids;
    const next = moveOne(this.pending() ?? ids, from, to);
    this.pending.set(next.join() === ids.join() ? null : next);
  }

  protected async save(): Promise<void> {
    if (await this.reorder('Save order', this.pending()!)) {
      this.pending.set(null);
    }
  }

  protected discard(): void {
    this.pending.set(null);
    this.workspace()?.reload();
  }

  private moveCapability(): Capability {
    if (!this.movable()) return { available: false, reason: FILTERED };
    if (this.pending()) return { available: false, reason: UNSAVED };
    return { available: true };
  }

  private async moveTo(
    title: string,
    order: typeof toTop,
    targets: readonly MediaTarget[],
  ): Promise<void> {
    await this.reorder(title, order(this.playlist()!.ids, trackIds(targets)));
  }

  /** Previews and applies a whole new order; true when it was applied. */
  private reorder(title: string, ids: number[]): Promise<boolean> {
    const id = this.id();
    return this.change({
      title,
      preview: () => this.api.patch(id, { ids }),
      apply: (token) => this.api.patch(id, { ids }, token),
    });
  }

  private remove(targets: readonly MediaTarget[]): Promise<boolean> {
    const id = this.id();
    const ids = trackIds(targets);
    return this.change({
      title: 'Remove from playlist',
      preview: () => this.api.removeTracks(id, ids),
      apply: (token) => this.api.removeTracks(id, ids, token),
    });
  }

  private async change(request: DryRunRequest): Promise<boolean> {
    try {
      if ((await this.flow.run(request)) === null) return false;
      this.invalidation.invalidate('playlists', 'audit');
      return true;
    } catch (error) {
      this.toasts.show({ message: problemMessage(error), tone: 'danger' });
      return false;
    }
  }
}
