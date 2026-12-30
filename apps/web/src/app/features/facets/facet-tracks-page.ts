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
import { ActivatedRoute } from '@angular/router';
import { injectInvalidation } from '@rn-forge/ng/core';
import { RnfButton } from '@rn-forge/ng-tailwind';
import { map } from 'rxjs';
import { facetSummaryGet } from '../../api/client';
import { counted, duration } from '../../core/format';
import type { ApolloKey } from '../../core/live/invalidation-keys';
import { MediaEditor } from '../../domain/media-editor/media-editor';
import { Workspace } from '../../domain/workspace/workspace';
import { PageHero } from '../../shell/page-hero';
import { facetTracksSource } from './facet-tracks-source';
import { Facet } from './facets';

/** The tracks behind one facet value, in the workspace grid. */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [PageHero, RnfButton, Workspace],
  selector: 'app-facet-tracks-page',
  host: { class: 'flex h-full min-h-0 flex-col' },
  template: `
    <app-page-hero [title]="value()">
      @if (line(); as l) {
        <span heroMeta data-testid="facet-meta">{{ l }}</span>
      }
      <div heroActions>
        @if (isArtist) {
          <button type="button" rnfButton (click)="editArtist()">
            Edit artist
          </button>
        }
      </div>
    </app-page-hero>
    <!-- The workspace never refetches on a new source, so rebuild it. -->
    @for (value of [value()]; track value) {
      <app-workspace
        class="min-h-0 flex-1 px-4 py-4 md:px-8 md:py-5"
        [source]="source()"
        columns="library"
        searchPlaceholder="Search within this view…"
        emptyText="No tracks match" />
    }
  `,
})
export class FacetTracksPage {
  private readonly route = inject(ActivatedRoute);
  private readonly facet: Facet = this.route.snapshot.data['facet'];
  private readonly editor = inject(MediaEditor);
  protected readonly isArtist = this.facet.field === 'albumartist';
  protected readonly value = toSignal(
    this.route.paramMap.pipe(map((p) => p.get('value') ?? '')),
    { requireSync: true },
  );
  protected readonly source = computed(() =>
    facetTracksSource(this.facet.field, this.value()),
  );
  /** The hero's line; null while loading or after an error. */
  protected readonly line = signal<string | null>(null);
  /** The number of the last fetch started; only it may answer. */
  private last = 0;

  constructor() {
    const invalidation = injectInvalidation<ApolloKey>();
    const version = computed(() => invalidation.version('facets'));
    let shown: string | null = null;
    effect(() => {
      const value = this.value();
      version();
      untracked(() => {
        if (value !== shown) this.line.set(null);
        shown = value;
        this.fetch(value);
      });
    });
  }

  protected editArtist(): void {
    void this.editor.open({ kind: 'artist', name: this.value() });
  }

  private fetch(value: string): void {
    const id = ++this.last;
    facetSummaryGet({
      path: { field: this.facet.field },
      query: { value },
      throwOnError: true,
    }).then(
      ({ data }) => {
        if (id !== this.last) return;
        this.line.set(
          [
            counted(data.trackCount, 'track'),
            counted(data.albumCount, 'album'),
            duration(data.totalLength),
          ].join(' · '),
        );
      },
      () => {
        if (id === this.last) this.line.set(null);
      },
    );
  }
}
