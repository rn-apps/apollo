import { ChangeDetectionStrategy, Component } from '@angular/core';
import { Workspace } from '../../domain/workspace/workspace';
import { PageHero } from '../../shell/page-hero';
import { tracksSource } from './tracks-source';

/** The Search page: the track workspace over the whole library, empty until a query is typed. */
@Component({
  selector: 'app-searches-page',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'flex h-full min-h-0 flex-col' },
  imports: [PageHero, Workspace],
  template: `
    <app-page-hero title="Search">
      <span heroMeta
        >Search with a beets query, such as genres:'Jazz' year:1990..2000</span
      >
    </app-page-hero>
    <app-workspace
      class="min-h-0 flex-1 px-4 py-4 md:px-8 md:py-5"
      [source]="source"
      columns="library"
      baseQuery=""
      [requireQuery]="true"
      emptyText="No tracks match"
      [exactFilters]="['genre', 'artist']" />
  `,
})
export class SearchesPage {
  protected readonly source = tracksSource;
}
