import {
  ChangeDetectionStrategy,
  Component,
  inject,
  signal,
} from '@angular/core';
import { ActivatedRoute } from '@angular/router';
import { problemMessage } from '@rn-forge/ng/core';
import { RnfStateBlock, RnfStateHeading } from '@rn-forge/ng-tailwind';
import { facetsGet, type FacetOut } from '../../api/client';
import { FacetView } from '../../domain/facets/facet-view';
import { PageHero } from '../../shell/page-hero';
import { Facet, facetLink } from './facets';

/** Values asked of the API; the table filters within them. */
const LIMIT = 500;

/** One facet's counted values; the route's `data.facet` says which. */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [FacetView, PageHero, RnfStateBlock, RnfStateHeading],
  selector: 'app-facet-page',
  host: { class: 'flex h-full min-h-0 flex-col' },
  template: `
    <app-page-hero [title]="facet.title" />
    <div class="flex min-h-0 flex-1 flex-col px-4 py-4 md:px-8 md:py-5">
      @if (answer(); as a) {
        @if (a.truncated) {
          <p data-testid="facet-truncated" class="pb-3 text-sm text-muted">
            Showing the first {{ limit }} {{ facet.label }}; filter to narrow
          </p>
        }
        <app-facet-view
          class="min-h-0 flex-1"
          variant="table"
          [rows]="a.values"
          [label]="facet.label"
          [link]="link" />
      }
      @if (error() !== null) {
        <rnf-state-block tone="danger" live="assertive">
          <h2 rnfStateHeading>Could not load</h2>
          <p data-testid="facet-error">{{ message(error()) }}</p>
        </rnf-state-block>
      }
    </div>
  `,
})
export class FacetPage {
  protected readonly facet: Facet =
    inject(ActivatedRoute).snapshot.data['facet'];
  protected readonly limit = LIMIT;
  protected readonly answer = signal<FacetOut | null>(null);
  protected readonly error = signal<unknown>(null);
  protected readonly message = problemMessage;
  protected readonly link = (value: string) =>
    facetLink(this.facet.slug, value);

  constructor() {
    facetsGet({
      path: { field: this.facet.field },
      query: { limit: LIMIT },
      throwOnError: true,
    }).then(
      ({ data }) => this.answer.set(data),
      (error: unknown) => this.error.set(error),
    );
  }
}
