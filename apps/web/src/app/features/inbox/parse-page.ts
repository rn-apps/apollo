import {
  ChangeDetectionStrategy,
  Component,
  computed,
  DestroyRef,
  inject,
  signal,
  OnInit,
} from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { RouterLink } from '@angular/router';
import {
  hasProblemType,
  injectInvalidation,
  problemMessage,
} from '@rn-forge/ng/core';
import {
  RnfButton,
  RnfControl,
  RnfEmptyState,
  RnfField,
  RnfSegmentedControl,
  RnfStateActions,
  RnfStateBlock,
  RnfStateHeading,
} from '@rn-forge/ng-tailwind';
import { catchError, of } from 'rxjs';
import {
  AcceptItemIn,
  InboxBulkApplyOut,
  InboxPlanOut,
  PatternOut,
  ProposalOut,
  proposalsAccept,
  proposalsCreate,
  ProposalsIn,
} from '../../api/client';
import type { ApolloKey } from '../../core/live/invalidation-keys';
import { DryRunFlow } from '../../domain/dry-run/dry-run-flow';
import { TrackFields } from '../../domain/media/fields';
import { TagValue } from '../../domain/media/media';
import { PageHero } from '../../shell/page-hero';
import { changesOf, defaultTicks, tickKey } from './parse-plan';
import { Promotion } from './promotion';

type Source = ProposalsIn['sources'][number];

const SOURCES: readonly { value: Source; label: string }[] = [
  { value: 'filename', label: 'File name' },
  { value: 'infojson', label: 'Info file' },
  { value: 'path', label: 'Path' },
];

const WAIT_MS = 400;
const STALE_NOTICE = 'The files changed. Review the new values.';

const ROW = 'grid grid-cols-1 md:grid-cols-[minmax(0,1fr)_minmax(0,2fr)]';
const CELL = 'min-w-0 !h-auto !w-auto wrap-anywhere';

const shown = (value: TagValue): string => {
  const text = Array.isArray(value) ? value.join(', ') : String(value ?? '');
  return text === '' ? '—' : text;
};

/** The review of proposed tags: the accept route's dry run is what Apply writes. */
@Component({
  selector: 'app-parse-page',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'flex h-full min-h-0 flex-col' },
  imports: [
    PageHero,
    RnfButton,
    RnfControl,
    RnfEmptyState,
    RnfField,
    RnfSegmentedControl,
    RnfStateActions,
    RnfStateBlock,
    RnfStateHeading,
    RouterLink,
  ],
  template: `
    <app-page-hero title="Parse tags">
      <a heroActions rnfButton routerLink="/inbox">Back to inbox</a>
    </app-page-hero>
    <div
      class="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto px-4 py-4 md:px-8 md:py-5">
      @if (notice(); as text) {
        <p role="status">{{ text }}</p>
      }
      @if (error() !== null) {
        <rnf-state-block tone="danger" live="assertive">
          <h2 rnfStateHeading>Could not parse tags</h2>
          <p data-testid="parse-error">{{ message(error()) }}</p>
        </rnf-state-block>
      }
      @if (paths.length === 0) {
        <rnf-empty-state>
          <h2 rnfStateHeading>Nothing to parse</h2>
          <div rnfStateActions>
            <a rnfButton routerLink="/inbox">Choose files in the inbox</a>
          </div>
        </rnf-empty-state>
      } @else if (outcome(); as done) {
        <div data-testid="outcome" class="flex flex-col gap-3">
          <p>
            Updated {{ done.changed }}
            {{ done.changed === 1 ? 'file' : 'files' }}
          </p>
          @if (done.failed.length > 0) {
            <ul class="wrap-anywhere">
              @for (failure of done.failed; track failure.path) {
                <li>{{ failure.path }}: {{ failure.reason }}</li>
              }
            </ul>
          }
          <div class="flex flex-wrap gap-2">
            <button type="button" rnfButton (click)="undo(done.batchId)">
              Undo
            </button>
            <a rnfButton variant="primary" routerLink="/inbox">Back to inbox</a>
          </div>
        </div>
      } @else {
        <rnf-segmented-control
          class="self-start"
          label="From"
          [options]="sources"
          [value]="source()"
          (valueChange)="chooseSource($event)" />
        @if (source() === 'filename') {
          <div class="flex flex-col gap-2">
            <rnf-field label="Filename pattern" [error]="patternError()">
              <input
                rnfControl
                type="text"
                spellcheck="false"
                class="w-full"
                [value]="pattern() ?? ''"
                (input)="edit($any($event.target).value)" />
            </rnf-field>
            <div class="flex flex-wrap gap-2">
              @for (suggestion of patterns(); track suggestion.pattern) {
                <button
                  type="button"
                  rnfButton
                  class="h-auto max-w-full whitespace-normal wrap-anywhere"
                  [attr.aria-pressed]="suggestion.pattern === used()"
                  (click)="choosePattern(suggestion.pattern)">
                  {{ suggestion.pattern }} · fits {{ suggestion.fits }} of
                  {{ paths.length }}
                </button>
              }
            </div>
            <p class="wrap-anywhere">Sample: {{ sample }}</p>
            <p class="wrap-anywhere">Supported: {{ supported() }}</p>
          </div>
        }
        @if (rows().length > 0) {
          <section>
            <div class="mb-2 flex flex-wrap gap-2">
              <button
                type="button"
                rnfButton
                [disabled]="applying()"
                (click)="selectAll()">
                Select all
              </button>
              <button
                type="button"
                rnfButton
                [disabled]="applying()"
                (click)="clearAll()">
                Clear all
              </button>
            </div>
            <table class="apollo-table block">
              <thead class="sr-only md:not-sr-only md:block">
                <tr [class]="row">
                  <th [class]="cell">File</th>
                  <th [class]="cell">Proposed values</th>
                </tr>
              </thead>
              <tbody class="block">
                @for (item of rows(); track item.target) {
                  <tr [class]="row">
                    <td [class]="cell">{{ item.path }}</td>
                    <td [class]="cell">
                      @for (value of item.fields; track value.field) {
                        <label class="flex items-start gap-2">
                          <input
                            type="checkbox"
                            class="mt-1"
                            [checked]="ticked(item.target, value.field)"
                            [disabled]="applying()"
                            (change)="
                              tick(
                                item.target,
                                value.field,
                                $any($event.target).checked
                              )
                            " />
                          <span class="min-w-0 wrap-anywhere">
                            {{ label(value.field) }}:
                            {{ show(value.current) }} →
                            {{ show(value.proposed) }}
                            @if (value.confidence === 'low') {
                              <span class="text-muted">low confidence</span>
                            }
                          </span>
                        </label>
                      }
                    </td>
                  </tr>
                }
              </tbody>
            </table>
          </section>
        }
        @if (matching() > 0) {
          <p>{{ matching() }} already match</p>
        }
        @if (skipped().length > 0) {
          <section>
            <h2 class="mb-2 text-lg font-semibold">
              Skipped ({{ skipped().length }})
            </h2>
            <ul class="wrap-anywhere">
              @for (file of skipped(); track file.path) {
                <li>{{ file.path }}: {{ file.reason }}</li>
              }
            </ul>
          </section>
        }
        <div class="flex flex-none">
          <button
            type="button"
            rnfButton
            variant="primary"
            data-testid="apply"
            [disabled]="affected() === 0 || pending()"
            (click)="apply()">
            Apply to {{ affected() }} of {{ paths.length }}
          </button>
        </div>
      }
    </div>
  `,
})
export class ParsePage implements OnInit {
  private readonly promotion = inject(Promotion);
  private readonly flow = inject(DryRunFlow);
  private readonly invalidation = injectInvalidation<ApolloKey>();
  /** The paths under review, as they were when it opened. */
  protected readonly paths = this.promotion.paths();
  private readonly descriptors = toSignal(
    inject(TrackFields)
      .descriptors()
      // The field keys stand in for the labels.
      .pipe(catchError(() => of([]))),
    { initialValue: [] },
  );
  /** Count the requests and changes, so only the latest answer is shown. */
  private requests = 0;
  private previews = 0;
  private timer: ReturnType<typeof setTimeout> | undefined;

  protected readonly message = problemMessage;
  protected readonly show = shown;
  protected readonly row = ROW;
  protected readonly cell = CELL;
  protected readonly sources = SOURCES;
  protected readonly sample = (this.paths[0] ?? '')
    .replace(/^.*\//, '')
    .replace(/\.[^.]*$/, '');

  protected readonly source = signal<Source>('filename');
  /** The field's text; null until the first answer or the first edit. */
  protected readonly pattern = signal<string | null>(null);
  /** The pattern the shown rows were read with. */
  protected readonly used = signal<string | null>(null);
  protected readonly patterns = signal<readonly PatternOut[]>([]);
  private readonly items = signal<ProposalOut[]>([]);
  private readonly ticks = signal<ReadonlySet<string>>(new Set());
  /** The dry run of the ticked values, and what was sent for it. */
  private readonly plan = signal<{
    sent: AcceptItemIn[];
    out: InboxPlanOut;
  } | null>(null);
  private readonly loading = signal(false);
  private readonly previewing = signal(false);
  protected readonly applying = signal(false);
  protected readonly error = signal<unknown>(null);
  protected readonly patternError = signal<string | null>(null);
  protected readonly notice = signal<string | null>(null);
  protected readonly outcome = signal<InboxBulkApplyOut | null>(null);

  protected readonly supported = computed(() =>
    [
      ...this.descriptors()
        .filter((d) => d.kind !== 'boolean' && !d.readOnly)
        .map((d) => d.key),
      'skip',
    ]
      .map((key) => `<${key}>`)
      .join(', '),
  );
  protected readonly rows = computed(() =>
    this.items().filter((i) => i.error === null && i.fields.length > 0),
  );
  protected readonly matching = computed(
    () =>
      this.items().filter((i) => i.error === null && i.fields.length === 0)
        .length,
  );
  protected readonly skipped = computed(() => [
    ...this.items()
      .filter((i) => i.error !== null)
      .map((i) => ({ path: i.path, reason: i.error! })),
    ...(this.plan()?.out.refusals ?? []).map((r) => ({
      path: r.target.replace(/^inbox:/, ''),
      reason: r.message,
    })),
  ]);
  protected readonly affected = computed(() => this.plan()?.out.affected ?? 0);
  protected readonly pending = computed(
    () => this.loading() || this.previewing() || this.applying(),
  );

  constructor() {
    inject(DestroyRef).onDestroy(() => this.drop());
  }

  ngOnInit(): void {
    if (this.paths.length > 0) void this.load();
  }

  protected label(key: string): string {
    return this.descriptors().find((d) => d.key === key)?.label ?? key;
  }

  protected chooseSource(source: Source): void {
    this.source.set(source);
    this.notice.set(null);
    void this.load();
  }

  protected choosePattern(pattern: string): void {
    this.pattern.set(pattern);
    this.notice.set(null);
    void this.load();
  }

  protected edit(pattern: string): void {
    this.pattern.set(pattern);
    this.notice.set(null);
    this.drop();
    this.loading.set(true);
    this.timer = setTimeout(() => void this.load(), WAIT_MS);
  }

  protected ticked(target: string, field: string): boolean {
    return this.ticks().has(tickKey(target, field));
  }

  protected tick(target: string, field: string, on: boolean): void {
    const ticks = new Set(this.ticks());
    if (on) ticks.add(tickKey(target, field));
    else ticks.delete(tickKey(target, field));
    this.ticks.set(ticks);
    void this.preview();
  }

  protected selectAll(): void {
    this.ticks.set(
      new Set(
        this.items().flatMap((i) =>
          i.fields.map((f) => tickKey(i.target, f.field)),
        ),
      ),
    );
    void this.preview();
  }

  protected clearAll(): void {
    this.ticks.set(new Set());
    void this.preview();
  }

  /** Forgets the pending request and any answer still to come. */
  private drop(): void {
    clearTimeout(this.timer);
    this.requests++;
  }

  private async load(): Promise<void> {
    this.drop();
    const request = this.requests;
    const source = this.source();
    this.loading.set(true);
    try {
      const { data } = await proposalsCreate({
        body: {
          targets: this.paths.map((path) => `inbox:${path}`),
          sources: [source],
          pattern: source === 'filename' ? this.pattern() : null,
        },
        throwOnError: true,
      });
      if (request !== this.requests) return;
      this.error.set(null);
      this.patternError.set(null);
      if (source === 'filename') {
        this.pattern.update((typed) => typed ?? data.pattern);
        this.used.set(data.pattern);
        this.patterns.set(data.patterns);
      }
      this.items.set(data.items);
      this.ticks.set(defaultTicks(data.items));
      void this.preview();
    } catch (error) {
      if (request !== this.requests) return;
      const invalid =
        source === 'filename' &&
        (error as { status?: number } | null)?.status === 422;
      this.patternError.set(invalid ? problemMessage(error) : null);
      this.error.set(invalid ? null : error);
      this.used.set(null);
      this.items.set([]);
      void this.preview();
    }
    this.loading.set(false);
  }

  /** Dry-runs the ticked values; nothing is asked when none is ticked. */
  private async preview(): Promise<void> {
    const request = ++this.previews;
    const sent = changesOf(this.items(), this.ticks());
    this.plan.set(null);
    this.previewing.set(sent.length > 0);
    if (sent.length === 0) return;
    try {
      const { data } = await proposalsAccept({
        body: { items: sent, dryRun: true },
        throwOnError: true,
      });
      if (request !== this.previews) return;
      this.plan.set({ sent, out: data as InboxPlanOut });
    } catch (error) {
      if (request !== this.previews) return;
      this.error.set(error);
    }
    this.previewing.set(false);
  }

  protected async apply(): Promise<void> {
    const plan = this.plan();
    if (!plan || this.affected() === 0 || this.pending()) return;
    this.applying.set(true);
    this.notice.set(null);
    this.error.set(null);
    try {
      const { data } = await proposalsAccept({
        body: {
          items: plan.sent,
          dryRun: false,
          planToken: plan.out.planToken,
        },
        throwOnError: true,
      });
      this.invalidation.invalidate('inbox', 'audit');
      this.outcome.set(data as InboxBulkApplyOut);
    } catch (error) {
      if (hasProblemType(error, '/problems/plan-stale')) {
        this.notice.set(STALE_NOTICE);
        await this.load();
      } else {
        this.error.set(error);
      }
    } finally {
      this.applying.set(false);
    }
  }

  protected undo(batchId: string): void {
    void this.flow
      .undo(batchId)
      .catch((error: unknown) => this.error.set(error));
  }
}
