import { DecimalPipe } from '@angular/common';
import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  signal,
} from '@angular/core';
import { takeUntilDestroyed, toObservable } from '@angular/core/rxjs-interop';
import { ActivatedRoute } from '@angular/router';
import { injectInvalidation, problemMessage } from '@rn-forge/ng/core';
import { RnfStateBlock, RnfStateHeading } from '@rn-forge/ng-tailwind';
import { skip } from 'rxjs';
import { facetsGet, type FacetOut } from '../../api/client';
import type { ApolloKey } from '../../core/live/invalidation-keys';
import { FacetView } from '../../domain/facets/facet-view';
import { PageHero } from '../../shell/page-hero';
import { Facet, facetLink } from './facets';

/** Values asked of the API; the table filters within them. */
const LIMIT = 500;

/** One facet's counted values; the route's `data.facet` says which. */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [DecimalPipe, FacetView, PageHero, RnfStateBlock, RnfStateHeading],
  selector: 'app-facet-page',
  host: { class: 'flex h-full min-h-0 flex-col' },
  template: `
    <app-page-hero [title]="facet.title">
      @if (error() === null && answer(); as a) {
        <span heroMeta>{{ a.total | number }} {{ facet.label }}</span>
      }
    </app-page-hero>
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
          [link]="link"
          [field]="facet.field" />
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

  /** The number of the last fetch started; only it may answer. */
  private last = 0;

  constructor() {
    const invalidation = injectInvalidation<ApolloKey>();
    toObservable(computed(() => invalidation.version('facets')))
      .pipe(skip(1), takeUntilDestroyed())
      .subscribe(() => this.fetch());
    this.fetch();
  }

  private fetch(): void {
    const id = ++this.last;
    facetsGet({
      path: { field: this.facet.field },
      query: { limit: LIMIT },
      throwOnError: true,
    }).then(
      ({ data }) => {
        if (id !== this.last) return;
        this.answer.set(data);
        this.error.set(null);
      },
      (error: unknown) => {
        if (id === this.last) this.error.set(error);
      },
    );
  }
}
