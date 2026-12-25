import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
} from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute } from '@angular/router';
import { map } from 'rxjs';
import { Workspace } from '../../domain/workspace/workspace';
import { PageHero } from '../../shell/page-hero';
import { facetTracksSource } from './facet-tracks-source';
import { Facet } from './facets';

/** The tracks behind one facet value, in the workspace grid. */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [PageHero, Workspace],
  selector: 'app-facet-tracks-page',
  host: { class: 'flex h-full min-h-0 flex-col' },
  template: `
    <app-page-hero [title]="value()" />
    <!-- The workspace never refetches on a new source, so rebuild it. -->
    @for (value of [value()]; track value) {
      <app-workspace
        class="min-h-0 flex-1 px-4 py-4 md:px-8 md:py-5"
        [source]="source()"
        columns="library"
        emptyText="No tracks match" />
    }
  `,
})
export class FacetTracksPage {
  private readonly route = inject(ActivatedRoute);
  private readonly facet: Facet = this.route.snapshot.data['facet'];
  protected readonly value = toSignal(
    this.route.paramMap.pipe(map((p) => p.get('value') ?? '')),
    { requireSync: true },
  );
  protected readonly source = computed(() =>
    facetTracksSource(this.facet.field, this.value()),
  );
}
