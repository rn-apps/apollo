import {
  ChangeDetectionStrategy,
  Component,
  computed,
  output,
  Signal,
  signal,
  WritableSignal,
} from '@angular/core';
import { takeUntilDestroyed, toObservable } from '@angular/core/rxjs-interop';
import { injectInvalidation, problemMessage } from '@rn-forge/ng/core';
import {
  catchError,
  debounceTime,
  EMPTY,
  from,
  map,
  merge,
  skip,
  startWith,
  Subject,
  switchMap,
  tap,
} from 'rxjs';
import { facetsGet } from '../../api/client';
import type { ApolloKey } from '../../core/live/invalidation-keys';
import { urlState } from '../../core/url-state';
import { FacetRow } from '../../domain/facets/facet-sort';
import { FacetView } from '../../domain/facets/facet-view';

const DEBOUNCE_MS = 200;
const LIMIT = 100;

/** One quick filter list: its field, its URL value and what the API answered. */
interface QuickList {
  field: string;
  title: string;
  label: string;
  current: WritableSignal<string | null>;
  typed: Subject<string>;
  rows: Signal<readonly FacetRow[] | null>;
  error: Signal<unknown>;
}

/** Genres and Artists to filter the list beside by one value each. */
@Component({
  selector: 'app-quick-filters',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'block' },
  imports: [FacetView],
  template: `
    @for (list of lists; track list.field) {
      <section class="pb-4">
        <h2
          class="pb-2 text-[11px] font-bold uppercase tracking-widest text-subtle">
          {{ list.title }}
        </h2>
        @if (list.error() !== null) {
          <p data-testid="quick-filter-error" class="text-sm text-muted">
            {{ message(list.error()) }}
          </p>
        } @else if (list.rows(); as rows) {
          <app-facet-view
            variant="list"
            [rows]="rows"
            [label]="list.label"
            [choosable]="true"
            [filterable]="true"
            [current]="list.current()"
            (choose)="toggle(list, $event)"
            (filterChange)="list.typed.next($event)" />
        }
      </section>
    }
  `,
})
export class QuickFilters {
  /** A value was set; clearing one does not emit. */
  readonly chosen = output<void>();
  protected readonly message = problemMessage;
  private readonly invalidation = injectInvalidation<ApolloKey>();
  private readonly version = toObservable(
    computed(() => this.invalidation.version('facets')),
  );
  private readonly url = urlState();
  protected readonly lists: readonly QuickList[] = [
    this.list('genres', 'Genres', this.url.genre),
    this.list('albumartist', 'Artists', this.url.artist),
  ];

  /** Choosing the current value clears it. */
  protected toggle(list: QuickList, value: string): void {
    const clearing = list.current() === value;
    list.current.set(clearing ? null : value);
    if (!clearing) this.chosen.emit();
  }

  private list(
    field: string,
    title: string,
    current: WritableSignal<string | null>,
  ): QuickList {
    const typed = new Subject<string>();
    const rows = signal<readonly FacetRow[] | null>(null);
    const error = signal<unknown>(null);
    let prefix = '';
    merge(
      typed.pipe(
        debounceTime(DEBOUNCE_MS),
        tap((text) => (prefix = text.trim())),
      ),
      this.version.pipe(skip(1)),
    )
      .pipe(
        startWith(null),
        // A newer request drops the older answer.
        switchMap(() =>
          from(
            facetsGet({
              path: { field },
              query: { prefix: prefix || undefined, limit: LIMIT },
              throwOnError: true,
            }),
          ).pipe(
            map(({ data }) => data.values),
            catchError((failure: unknown) => {
              // The error replaces the box, so its text is gone too.
              prefix = '';
              error.set(failure);
              return EMPTY;
            }),
          ),
        ),
        takeUntilDestroyed(),
      )
      .subscribe((values) => {
        rows.set(values);
        error.set(null);
      });
    return {
      field,
      title,
      label: title.toLowerCase(),
      current,
      typed,
      rows,
      error,
    };
  }
}
