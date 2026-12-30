import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  signal,
} from '@angular/core';
import { takeUntilDestroyed, toObservable } from '@angular/core/rxjs-interop';
import { injectInvalidation, problemMessage } from '@rn-forge/ng/core';
import {
  RnfButton,
  RnfStateBlock,
  RnfStateHeading,
  RnfToasts,
} from '@rn-forge/ng-tailwind';
import { skip } from 'rxjs';
import {
  annotationsOrphans,
  type OrphanOut,
  type OrphansOut,
  type Strategy,
  type SuggestionOut,
} from '../../api/client';
import type { ApolloKey } from '../../core/live/invalidation-keys';
import { AnnotationsApi } from '../../domain/annotations/annotations-api';
import { formatValue } from '../../domain/dry-run/diff';
import { DryRunFlow, DryRunRequest } from '../../domain/dry-run/dry-run-flow';
import { PageCard } from '../../shell/page-card';
import { PageHero } from '../../shell/page-hero';

const STRATEGIES: { label: string; value: Strategy }[] = [
  { label: 'Merge', value: 'merge' },
  { label: 'Keep existing', value: 'keep_target' },
  { label: 'Replace existing', value: 'keep_source' },
];

/** The annotations whose artist or album left the library. */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [PageCard, PageHero, RnfButton, RnfStateBlock, RnfStateHeading],
  selector: 'app-annotations-page',
  host: { class: 'flex h-full min-h-0 flex-col' },
  template: `
    <app-page-hero title="Annotation linkage">
      <span heroMeta
        >Non-tag facts survive renames; nothing is relinked without
        confirmation.</span
      >
    </app-page-hero>
    <div class="min-h-0 flex-1 overflow-auto px-4 py-4 md:px-8 md:py-5">
      <div class="flex flex-col gap-4">
        <p class="text-sm text-muted">
          Annotations are retained after external renames. Suggestions are never
          applied automatically.
        </p>
        @if (error() !== null) {
          <rnf-state-block tone="danger" live="assertive">
            <h2 rnfStateHeading>Could not load</h2>
            <p data-testid="annotations-error">{{ message(error()) }}</p>
          </rnf-state-block>
        }
        @if (answer(); as a) {
          @for (orphan of a.items; track orphan.kind + ':' + orphan.key) {
            <app-page-card
              data-testid="orphan"
              [level]="2"
              [heading]="heading(orphan)">
              <div class="flex flex-col gap-3 px-4 pb-4 text-sm">
                @if (fields(orphan); as line) {
                  <p data-testid="orphan-fields">{{ line }}</p>
                }
                <div class="flex flex-wrap gap-2">
                  @for (s of orphan.suggestions; track s.key) {
                    <button type="button" rnfButton (click)="pick(orphan, s)">
                      {{ s.name }} {{ percent(s) }}
                    </button>
                  }
                  <button type="button" rnfButton (click)="remove(orphan)">
                    Delete
                  </button>
                </div>
                @if (conflict(); as c) {
                  @if (c.orphan === orphan) {
                    <p>{{ c.target.name }} already has an annotation.</p>
                    <div class="flex flex-wrap gap-2">
                      @for (strategy of strategies; track strategy.value) {
                        <button
                          type="button"
                          rnfButton
                          (click)="relink(orphan, c.target, strategy.value)">
                          {{ strategy.label }}
                        </button>
                      }
                    </div>
                  }
                }
              </div>
            </app-page-card>
          } @empty {
            <p class="text-muted">No orphaned annotations.</p>
          }
        }
      </div>
    </div>
  `,
})
export class AnnotationsPage {
  private readonly api = inject(AnnotationsApi);
  private readonly flow = inject(DryRunFlow);
  private readonly toasts = inject(RnfToasts);
  private readonly invalidation = injectInvalidation<ApolloKey>();

  protected readonly strategies = STRATEGIES;
  protected readonly message = problemMessage;
  protected readonly answer = signal<OrphansOut | null>(null);
  protected readonly error = signal<unknown>(null);
  /** The annotated suggestion waiting for a strategy. */
  protected readonly conflict = signal<{
    orphan: OrphanOut;
    target: SuggestionOut;
  } | null>(null);

  /** The number of the last fetch started; only it may answer. */
  private last = 0;

  constructor() {
    toObservable(
      computed(
        () =>
          this.invalidation.version('facets') +
          this.invalidation.version('albums'),
      ),
    )
      .pipe(skip(1), takeUntilDestroyed())
      .subscribe(() => this.fetch());
    this.fetch();
  }

  protected heading(orphan: OrphanOut): string {
    return `${orphan.kind === 'artist' ? 'Artist' : 'Album'}: ${orphan.name}`;
  }

  protected fields(orphan: OrphanOut): string {
    return Object.entries(orphan.annotation)
      .map(([field, value]) => `${field}: ${formatValue(value)}`)
      .join(' · ');
  }

  protected percent(suggestion: SuggestionOut): string {
    return `${Math.round(suggestion.score * 100)}%`;
  }

  protected pick(orphan: OrphanOut, target: SuggestionOut): void {
    if (target.annotated) {
      this.conflict.set({ orphan, target });
      return;
    }
    void this.relink(orphan, target);
  }

  protected relink(
    orphan: OrphanOut,
    target: SuggestionOut,
    strategy?: Strategy,
  ): Promise<void> {
    const values = {
      kind: orphan.kind,
      fromKey: orphan.key,
      toKey: target.key,
      strategy,
    };
    return this.run({
      title: 'Relink annotation',
      preview: () => this.api.relink(values),
      apply: (token) => this.api.relink(values, token),
    });
  }

  protected remove(orphan: OrphanOut): Promise<void> {
    return this.run({
      title: 'Delete annotation',
      preview: () => this.api.remove(orphan.kind, orphan.key),
      apply: (token) => this.api.remove(orphan.kind, orphan.key, token),
    });
  }

  private async run(request: DryRunRequest): Promise<void> {
    this.conflict.set(null);
    try {
      if ((await this.flow.run(request)) === null) return;
      this.fetch();
      this.invalidation.invalidate('facets', 'albums', 'audit');
    } catch (error) {
      this.toasts.show({ message: problemMessage(error), tone: 'danger' });
    }
  }

  private fetch(): void {
    const id = ++this.last;
    annotationsOrphans({ throwOnError: true }).then(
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
