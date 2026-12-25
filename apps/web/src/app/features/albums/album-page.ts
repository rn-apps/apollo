import {
  ChangeDetectionStrategy,
  Component,
  computed,
  effect,
  inject,
  signal,
} from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { hasProblemType, problemMessage } from '@rn-forge/ng/core';
import {
  RnfButton,
  RnfStateActions,
  RnfStateBlock,
  RnfStateHeading,
} from '@rn-forge/ng-tailwind';
import { map } from 'rxjs';
import { albumsGet, type AlbumOut } from '../../api/client';
import { duration } from '../../core/format';
import { Workspace } from '../../domain/workspace/workspace';
import { PageHero } from '../../shell/page-hero';
import { albumTracksSource } from './album-tracks-source';

const count = (n: number, noun: string) => `${n} ${noun}${n === 1 ? '' : 's'}`;

/** One album: its header, then its tracks in the workspace grid. */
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
  selector: 'app-album-page',
  host: { class: 'flex h-full min-h-0 flex-col' },
  template: `
    <app-page-hero
      [title]="album()?.album ?? 'Album'"
      [context]="{ albumTitle: album()?.album }" />
    <div class="flex min-h-0 flex-1 flex-col px-4 py-4 md:px-8 md:py-5">
      @if (album(); as a) {
        <p data-testid="album-meta" class="pb-3 text-sm text-muted">
          {{ meta(a) }}
        </p>
        <app-workspace
          class="min-h-0 flex-1"
          [source]="source()!"
          columns="album"
          emptyText="No tracks match" />
      }
      @if (error() !== null) {
        @if (notFound()) {
          <rnf-state-block>
            <h2 rnfStateHeading>This album no longer exists</h2>
            <div rnfStateActions>
              <a rnfButton routerLink="/albums">All albums</a>
            </div>
          </rnf-state-block>
        } @else {
          <rnf-state-block tone="danger" live="assertive">
            <h2 rnfStateHeading>Could not load</h2>
            <p data-testid="album-error">{{ message(error()) }}</p>
          </rnf-state-block>
        }
      }
    </div>
  `,
})
export class AlbumPage {
  private readonly id = toSignal(
    inject(ActivatedRoute).paramMap.pipe(map((p) => p.get('id') ?? '')),
    { requireSync: true },
  );
  protected readonly album = signal<AlbumOut | null>(null);
  protected readonly error = signal<unknown>(null);
  protected readonly notFound = computed(() =>
    hasProblemType(this.error(), '/problems/not-found'),
  );
  protected readonly message = problemMessage;
  protected readonly source = computed(() => {
    const album = this.album();
    return album === null ? null : albumTracksSource(album.id);
  });

  constructor() {
    effect(() => {
      const id = this.id();
      this.album.set(null);
      this.error.set(null);
      albumsGet({ path: { album_id: id }, throwOnError: true }).then(
        ({ data }) => {
          if (this.id() === id) this.album.set(data);
        },
        (error: unknown) => {
          if (this.id() === id) this.error.set(error);
        },
      );
    });
  }

  protected meta(album: AlbumOut): string {
    return [
      album.albumartist,
      album.year,
      count(album.trackCount, 'track'),
      album.discCount > 1 ? count(album.discCount, 'disc') : null,
      duration(album.totalLength),
    ]
      .filter((part) => part !== null)
      .join(' · ');
  }
}
