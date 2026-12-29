import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
} from '@angular/core';
import { toObservable, toSignal } from '@angular/core/rxjs-interop';
import { injectInvalidation } from '@rn-forge/ng/core';
import { RnfSegmentedControl } from '@rn-forge/ng-tailwind';
import { catchError, from, map, of, switchMap } from 'rxjs';
import { errorsSummary } from '../../api/client';
import { grouped, relative } from '../../core/format';
import type { ApolloKey } from '../../core/live/invalidation-keys';
import { urlState } from '../../core/url-state';
import { ExactFilters } from '../../domain/workspace/media-list';
import { Workspace } from '../../domain/workspace/workspace';
import { PageHero } from '../../shell/page-hero';
import { createErrorsSource, knownRule, RULES } from './errors-source';

/** The Errors page: the tracks failing a check, in the workspace grid. */
@Component({
  selector: 'app-errors-page',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'flex h-full min-h-0 flex-col' },
  imports: [PageHero, RnfSegmentedControl, Workspace],
  template: `
    <app-page-hero title="Errors">
      <span heroMeta>Blocking validation failures in the indexed library.</span>
    </app-page-hero>
    <div class="flex flex-col gap-1 px-4 pt-4 text-xs text-muted md:px-8">
      @if (summaryLine(); as line) {
        <p data-testid="errors-summary" class="text-sm text-fg">{{ line }}</p>
      }
      <p data-testid="errors-note">
        Unknown frames, multi-valued native tags, and ID3v1 are advisory and do
        not appear here unless another blocking check fails.
      </p>
    </div>
    <app-workspace
      class="min-h-0 flex-1 px-4 py-4 md:px-8 md:py-5"
      [source]="source"
      columns="errors"
      [exact]="exact()"
      [emptyText]="rule() ? 'No tracks match' : 'No blocking errors'"
      [emptyHint]="rule() ? null : hint">
      <rnf-segmented-control
        workspaceFilters
        label="Rule"
        [options]="rules()"
        [value]="rule() ?? 'all'"
        (valueChange)="choose($event)" />
    </app-workspace>
  `,
})
export class ErrorsPage {
  private readonly url = urlState();
  private readonly invalidation = injectInvalidation<ApolloKey>();

  protected readonly source = createErrorsSource();
  protected readonly hint = 'Indexed tracks pass tag, file, and audio checks.';

  /** The URL's rule; a value the API does not know counts as All. */
  protected readonly rule = computed(() => knownRule(this.url.rule()));
  protected readonly exact = computed((): ExactFilters => {
    const rule = this.rule();
    return rule ? { rule } : {};
  });

  private readonly summary = toSignal(
    toObservable(
      computed(
        () =>
          this.invalidation.version('errors') +
          this.invalidation.version('tracks'),
      ),
    ).pipe(
      switchMap(() =>
        from(errorsSummary({ throwOnError: true })).pipe(
          map(({ data }) => data),
          catchError(() => of(null)),
        ),
      ),
    ),
    { initialValue: null },
  );

  protected readonly summaryLine = computed(() => {
    const summary = this.summary();
    if (!summary) return null;
    if (summary.checkedAt === null) {
      return 'Not yet checked. No validation sweep has run — start a scan to populate results.';
    }
    return [
      `${grouped(summary.total)} failing`,
      `${grouped(summary.checked)} checked`,
      ...(summary.stale ? [`${grouped(summary.stale)} stale`] : []),
      `last validated ${relative(summary.checkedAt)}`,
    ].join(' · ');
  });

  protected readonly rules = computed(() => {
    const summary = this.summary();
    const option = (value: string, label: string, total?: number) => ({
      value,
      label,
      ...(summary && { count: String(total ?? 0) }),
    });
    return [
      option('all', 'All', summary?.total),
      ...RULES.map(({ key, label }) => option(key, label, summary?.rules[key])),
    ];
  });

  protected choose(rule: string): void {
    this.url.rule.set(rule === 'all' ? null : rule);
  }
}
