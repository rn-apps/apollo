import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  signal,
} from '@angular/core';
import { toObservable, toSignal } from '@angular/core/rxjs-interop';
import { Router } from '@angular/router';
import { injectInvalidation, problemMessage } from '@rn-forge/ng/core';
import {
  RnfButton,
  RnfSegmentedControl,
  RnfToasts,
} from '@rn-forge/ng-tailwind';
import { catchError, firstValueFrom, from, map, of, switchMap } from 'rxjs';
import { errorsRecheck, errorsSummary, RecheckIn } from '../../api/client';
import { grouped, relative } from '../../core/format';
import type { ApolloKey } from '../../core/live/invalidation-keys';
import { LiveState } from '../../core/live/live-state';
import { urlState } from '../../core/url-state';
import { DryRunFlow } from '../../domain/dry-run/dry-run-flow';
import { JobProgress } from '../../domain/job-progress/job-progress';
import { mediaCapabilities } from '../../domain/media/capabilities';
import { MediaTarget } from '../../domain/media/media';
import { TagsFromPath } from '../../domain/media/tags-from-path';
import { Relocate } from '../../domain/relocate/relocate';
import { ExactFilters } from '../../domain/workspace/media-list';
import { Workspace, WorkspaceAction } from '../../domain/workspace/workspace';
import { PageHero } from '../../shell/page-hero';
import { createErrorsSource, knownRule, RULES } from './errors-source';

const ALREADY_RUNNING = 'A re-check is already running';
const MAX_FROM_PATH = 200;

const trackIds = (targets: readonly MediaTarget[]) =>
  targets.flatMap((t) => (t.kind === 'track' ? [t.id] : []));

/** The Errors page: the tracks failing a check, in the workspace grid. */
@Component({
  selector: 'app-errors-page',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'flex h-full min-h-0 flex-col' },
  imports: [JobProgress, PageHero, RnfButton, RnfSegmentedControl, Workspace],
  template: `
    <app-page-hero title="Errors">
      <span heroMeta>Blocking validation failures in the indexed library.</span>
      <div heroActions class="flex flex-wrap items-center gap-3">
        <button
          type="button"
          rnfButton
          [disabled]="busy()"
          [disabledReason]="busyReason()"
          (click)="recheck({ staleOnly: true })">
          Re-check stale
        </button>
        <button
          type="button"
          rnfButton
          variant="primary"
          [disabled]="busy()"
          [disabledReason]="busyReason()"
          (click)="recheck({})">
          Re-check all
        </button>
      </div>
    </app-page-hero>
    <div class="flex flex-col gap-1 px-4 pt-4 text-xs text-muted md:px-8">
      @if (running(); as job) {
        <app-job-progress
          variant="row"
          [job]="job"
          [link]="'/jobs/' + job.id" />
      }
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
      [bulkActions]="actions"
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
  private readonly live = inject(LiveState);
  private readonly router = inject(Router);
  private readonly toasts = inject(RnfToasts);
  private readonly flow = inject(DryRunFlow);
  private readonly fromPath = inject(TagsFromPath);
  private readonly relocate = inject(Relocate);
  private readonly submitting = signal(false);

  /** The check job now queued or running, if any. */
  protected readonly running = computed(() =>
    [...this.live.jobs().values()].find((job) => job.type === 'check'),
  );
  protected readonly busy = computed(
    () => !!this.running() || this.submitting(),
  );
  protected readonly busyReason = computed(() =>
    this.busy() ? ALREADY_RUNNING : undefined,
  );
  protected readonly actions: readonly WorkspaceAction[] = [
    {
      id: 'recheck',
      label: (count) => `Re-check ${grouped(count)}`,
      capability: () =>
        this.running()
          ? { available: false, reason: ALREADY_RUNNING }
          : { available: true },
      run: (targets) => void this.recheck({ ids: trackIds(targets) }),
    },
    {
      id: 'tags-from-path',
      label: (count) => `Update tags from path ${grouped(count)}`,
      capability: (targets) =>
        targets.length > MAX_FROM_PATH
          ? { available: false, reason: 'Select at most 200 tracks' }
          : mediaCapabilities(this.live.status()).tags,
      run: (targets) => void this.updateTags(trackIds(targets)),
    },
    {
      id: 'relocate',
      label: (count) => `Relocate ${grouped(count)}`,
      capability: () => mediaCapabilities(this.live.status()).tags,
      run: (targets) =>
        void this.relocate.run(trackIds(targets)).catch((error: unknown) =>
          this.toasts.show({
            message: problemMessage(error),
            tone: 'danger',
          }),
        ),
    },
  ];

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

  /** Queues a check job; the live stream then shows it run. */
  protected async recheck(body: RecheckIn): Promise<void> {
    if (this.busy()) return;
    this.submitting.set(true);
    try {
      const { data } = await errorsRecheck({ body, throwOnError: true });
      this.toasts.show({
        message: 'Re-check queued',
        tone: 'success',
        action: {
          label: 'View job',
          run: () => void this.router.navigate(['/jobs', data.jobId]),
        },
      });
    } catch (error) {
      this.toasts.show({ message: problemMessage(error), tone: 'danger' });
    } finally {
      this.submitting.set(false);
    }
  }

  private async updateTags(ids: number[]): Promise<void> {
    try {
      await this.flow.run({
        title: 'Update tags from path',
        preview: () => firstValueFrom(this.fromPath.preview(ids)),
        apply: (token) => firstValueFrom(this.fromPath.apply(token)),
      });
    } catch (error) {
      this.toasts.show({ message: problemMessage(error), tone: 'danger' });
    }
  }

  protected choose(rule: string): void {
    this.url.rule.set(rule === 'all' ? null : rule);
  }
}
