import {
  ChangeDetectionStrategy,
  Component,
  computed,
  effect,
  inject,
  signal,
  untracked,
  OnInit,
} from '@angular/core';
import { toObservable, takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { RouterLink } from '@angular/router';
import {
  hasProblemType,
  injectInvalidation,
  problemMessage,
} from '@rn-forge/ng/core';
import {
  RnfButton,
  RnfEmptyState,
  RnfStateActions,
  RnfStateBlock,
  RnfStateHeading,
  RnfStatusBadge,
} from '@rn-forge/ng-tailwind';
import { skip } from 'rxjs';
import {
  InboxFailureOut,
  inboxList,
  inboxPromote,
  jobsGet,
  JobSubmitted,
  PromoteItemOut,
  PromotePlanOut,
} from '../../api/client';
import { TERMINAL_STATES } from '../../core/live/frames';
import type { ApolloKey } from '../../core/live/invalidation-keys';
import { LiveState } from '../../core/live/live-state';
import { DryRunFlow } from '../../domain/dry-run/dry-run-flow';
import {
  JobProgress,
  JobSnapshot,
} from '../../domain/job-progress/job-progress';
import { WAITING_FOR_API } from '../../domain/media/capabilities';
import { displayTitle } from '../../domain/media/display-title';
import { MediaTarget } from '../../domain/media/media';
import { MediaEditor } from '../../domain/media-editor/media-editor';
import { PageHero } from '../../shell/page-hero';
import { requiredTag } from './inbox-source';
import { Promotion } from './promotion';

/** What the promotion job answers with. */
interface PromotionResult {
  batchId: string;
  promoted: number;
  failed: InboxFailureOut[];
}

const STALE_NOTICE = 'The files changed. Review the new plan.';

/** The most files a list request can ask for. */
const TITLES_PAGE_SIZE = 500;

const REASONS = {
  unreadable: 'Cannot be read',
  'destination-exists': 'Already in the library',
  'destination-taken': 'Same destination as another file here',
} as const;

/** Why a file is blocked, in words; the missing tags are named together. */
function why(item: PromoteItemOut): string {
  const missing: string[] = [];
  const words: string[] = [];
  for (const { code, field } of item.reasons) {
    if (code === 'missing-tag') {
      missing.push(requiredTag(field)?.label.toLowerCase() ?? 'tags');
    } else {
      words.push(REASONS[code]);
    }
  }
  if (missing.length > 0) {
    const last = missing.pop();
    const list = missing.length ? `${missing.join(', ')} and ${last}` : last;
    words.unshift(`Needs ${list}`);
  }
  return words.join('; ');
}

const ROW =
  'grid grid-cols-1 items-center md:grid-cols-[8rem_minmax(0,1fr)_minmax(0,2fr)]';
const CELL = 'min-w-0 wrap-anywhere max-md:h-auto';
const STATE = `${CELL} !w-auto md:col-start-1 md:row-start-1`;
const MIDDLE = `${CELL} md:col-start-2 md:row-start-1`;
const END = `${CELL} md:col-start-3 md:row-start-1`;

/** The review before promoting: what can go to the library, what cannot and why. */
@Component({
  selector: 'app-promote-page',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'flex h-full min-h-0 flex-col' },
  imports: [
    JobProgress,
    PageHero,
    RnfButton,
    RnfEmptyState,
    RnfStateActions,
    RnfStateBlock,
    RnfStateHeading,
    RnfStatusBadge,
    RouterLink,
  ],
  template: `
    <app-page-hero title="Promote to library" />
    <div
      class="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto px-4 py-4 md:px-8 md:py-5">
      @if (notice(); as text) {
        <p role="status">{{ text }}</p>
      }
      @if (error() !== null) {
        <rnf-state-block tone="danger" live="assertive">
          <h2 rnfStateHeading>Could not promote</h2>
          <p data-testid="promote-error">{{ message(error()) }}</p>
        </rnf-state-block>
      }
      @if (nothing()) {
        <rnf-empty-state>
          <h2 rnfStateHeading>Nothing to promote</h2>
          <div rnfStateActions>
            <a rnfButton routerLink="/inbox">Choose files in the inbox</a>
          </div>
        </rnf-empty-state>
      } @else if (outcome(); as done) {
        <div data-testid="outcome" class="flex flex-col gap-3">
          <p>
            Promoted {{ done.promoted }}
            {{ done.promoted === 1 ? 'file' : 'files' }}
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
      } @else if (plan()) {
        @if (ready().length > 0) {
          <section data-testid="ready">
            <h2 class="mb-2 text-lg font-semibold">
              Ready ({{ ready().length }})
            </h2>
            <table class="apollo-table block">
              <thead class="sr-only md:not-sr-only md:block">
                <tr [class]="row">
                  <th [class]="stateCell">State</th>
                  <th [class]="middleCell">File</th>
                  <th [class]="endCell">Goes to</th>
                </tr>
              </thead>
              <tbody class="block">
                @for (item of ready(); track item.path) {
                  <tr [class]="row">
                    <td data-testid="state" [class]="stateCell">
                      <rnf-status-badge tone="success" label="Ready" />
                    </td>
                    <td data-testid="file" [class]="middleCell">
                      {{ name(item.path) }}
                    </td>
                    <td data-testid="destination" [class]="endCell">
                      {{ item.destination }}
                    </td>
                  </tr>
                }
              </tbody>
            </table>
          </section>
        }
        @if (blocked().length > 0) {
          <section data-testid="blocked">
            <h2 class="mb-2 text-lg font-semibold">
              Blocked ({{ blocked().length }})
            </h2>
            <table class="apollo-table block">
              <thead class="sr-only md:not-sr-only md:block">
                <tr [class]="row">
                  <th [class]="stateCell">State</th>
                  <th [class]="endCell">Why</th>
                  <th [class]="middleCell">File</th>
                </tr>
              </thead>
              <tbody class="block">
                @for (item of blocked(); track item.path) {
                  <tr [class]="row">
                    <td data-testid="state" [class]="stateCell">
                      <rnf-status-badge tone="warning" label="Blocked" />
                    </td>
                    <td data-testid="why" [class]="endCell">
                      {{ why(item) }}
                    </td>
                    <td data-testid="file" [class]="middleCell">
                      <button
                        type="button"
                        rnfButton
                        variant="ghost"
                        class="h-auto max-w-full !px-0 whitespace-normal text-start underline underline-offset-4 wrap-anywhere"
                        (click)="fix(item.path)">
                        {{ name(item.path) }}
                      </button>
                    </td>
                  </tr>
                }
              </tbody>
            </table>
          </section>
        }
        @if (job(); as running) {
          <app-job-progress variant="full" [job]="running" />
          @if (ended()) {
            <a rnfButton class="flex-none self-start" routerLink="/inbox">
              Back to inbox
            </a>
          }
        } @else {
          <div class="flex flex-none flex-wrap items-center gap-3">
            <button
              type="button"
              rnfButton
              variant="primary"
              data-testid="promote"
              [disabled]="ready().length === 0 || applying()"
              [disabledReason]="
                ready().length === 0 ? 'No file is ready' : undefined
              "
              (click)="apply()">
              {{ applyLabel() }}
            </button>
            <label class="flex items-center gap-2">
              <input
                type="checkbox"
                data-testid="add-to-music"
                [checked]="addToMusic()"
                [disabled]="!music().available"
                [attr.aria-describedby]="
                  music().available ? null : 'add-to-music-reason'
                "
                (change)="wantsMusic.set($any($event.target).checked)" />
              Add to Music.app
            </label>
            @if (!music().available) {
              <span id="add-to-music-reason">{{ music().reason }}</span>
            }
          </div>
        }
      }
    </div>
  `,
})
export class PromotePage implements OnInit {
  private readonly promotion = inject(Promotion);
  private readonly flow = inject(DryRunFlow);
  private readonly editor = inject(MediaEditor);
  private readonly live = inject(LiveState);
  private readonly invalidation = injectInvalidation<ApolloKey>();
  /** The paths under review, as they were when it opened. */
  private readonly paths = this.promotion.paths();
  /** Counts the plan requests, so only the latest answer is shown. */
  private requests = 0;
  /** The paths the running job was asked to promote. */
  private sent: readonly string[] = [];
  private finishing = false;

  protected readonly message = problemMessage;
  protected readonly why = why;
  protected readonly row = ROW;
  protected readonly stateCell = STATE;
  protected readonly middleCell = MIDDLE;
  protected readonly endCell = END;

  protected readonly plan = signal<PromotePlanOut | null>(null);
  private readonly titles = signal<ReadonlyMap<string, string>>(new Map());
  protected readonly error = signal<unknown>(null);
  protected readonly notice = signal<string | null>(null);
  protected readonly applying = signal(false);
  protected readonly job = signal<JobSnapshot | null>(null);
  /** Whether the job ended without a result. */
  protected readonly ended = signal(false);
  protected readonly outcome = signal<PromotionResult | null>(null);

  /** The owner's choice; it counts only while Music.app is available. */
  protected readonly wantsMusic = signal(true);
  protected readonly music = computed(() => {
    const capability = this.live.status()?.capabilities?.['music_app'];
    return {
      available: capability?.available === true,
      reason: capability ? capability.reason : WAITING_FOR_API,
    };
  });
  protected readonly addToMusic = computed(
    () => this.music().available && this.wantsMusic(),
  );

  protected readonly ready = computed(
    () => this.plan()?.items.filter((i) => i.state === 'ready') ?? [],
  );
  protected readonly blocked = computed(
    () => this.plan()?.items.filter((i) => i.state === 'blocked') ?? [],
  );
  protected readonly nothing = computed(
    () =>
      this.paths.length === 0 ||
      (this.job() === null && this.plan()?.items.length === 0),
  );
  protected readonly applyLabel = computed(() => {
    const ready = this.ready().length;
    const total = ready + this.blocked().length;
    return ready === total || ready === 0
      ? `Promote ${total}`
      : `Promote ${ready} of ${total}`;
  });

  ngOnInit(): void {
    if (this.paths.length > 0) void this.load();
  }

  constructor() {
    toObservable(computed(() => this.invalidation.version('inbox')))
      .pipe(skip(1), takeUntilDestroyed())
      .subscribe(() => {
        // Once a job runs, the files leave the inbox; the plan stays as sent.
        if (this.paths.length > 0 && this.job() === null) void this.load();
      });
    effect(() => {
      const id = this.job()?.id;
      if (!id) return;
      const state = this.live.lastFrames().get(id)?.state;
      if (state && TERMINAL_STATES.has(state)) {
        untracked(() => void this.finish(id));
      }
    });
  }

  private async load(): Promise<void> {
    const request = ++this.requests;
    void this.loadTitles(request);
    try {
      const { data } = await inboxPromote({
        body: { paths: [...this.paths], dryRun: true },
        throwOnError: true,
      });
      if (request !== this.requests) return;
      this.error.set(null);
      this.plan.set(data as PromotePlanOut);
    } catch (error) {
      if (request === this.requests) this.error.set(error);
    }
  }

  /** The plan has paths only; the inbox list has the titles. */
  private async loadTitles(request: number): Promise<void> {
    const wanted = new Set(this.paths);
    const titles = new Map<string, string>();
    let pageToken: string | null = null;
    try {
      do {
        const { data }: Awaited<ReturnType<typeof inboxList<true>>> =
          await inboxList({
            query: { pageToken, pageSize: TITLES_PAGE_SIZE },
            throwOnError: true,
          });
        for (const file of data.items) {
          if (wanted.delete(file.path) && file.title) {
            titles.set(file.path, file.title);
          }
        }
        pageToken = data.nextPageToken;
      } while (pageToken && wanted.size > 0);
    } catch {
      // The file names stand in for the titles.
      return;
    }
    if (request === this.requests) this.titles.set(titles);
  }

  protected name(path: string): string {
    return displayTitle(this.titles().get(path) ?? '', path);
  }

  protected fix(path: string): void {
    const target = (p: string): MediaTarget => ({ kind: 'inbox', path: p });
    void this.editor.open(
      target(path),
      this.blocked().map((item) => target(item.path)),
    );
  }

  protected async apply(): Promise<void> {
    const plan = this.plan();
    if (!plan || this.ready().length === 0) return;
    const sent = this.ready().map((item) => item.path);
    this.applying.set(true);
    this.notice.set(null);
    this.error.set(null);
    try {
      const { data } = await inboxPromote({
        body: {
          paths: [...this.paths],
          dryRun: false,
          planToken: plan.planToken,
          addToMusic: this.addToMusic(),
        },
        throwOnError: true,
      });
      this.sent = sent;
      this.job.set({
        id: (data as JobSubmitted).jobId,
        type: 'inbox_promote',
        state: 'pending',
        progress: 0,
        progressNote: null,
        error: null,
      });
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

  private async finish(jobId: string): Promise<void> {
    if (this.finishing) return;
    this.finishing = true;
    try {
      const { data } = await jobsGet({
        path: { job_id: jobId },
        throwOnError: true,
      });
      const result = data.result as PromotionResult | null;
      if (!result) {
        this.ended.set(true);
        return;
      }
      const failed = new Set(result.failed.map((f) => f.path));
      const promoted = new Set(this.sent.filter((p) => !failed.has(p)));
      this.promotion.paths.update((paths) =>
        paths.filter((p) => !promoted.has(p)),
      );
      this.outcome.set(result);
    } catch (error) {
      this.error.set(error);
      this.ended.set(true);
    }
  }

  protected undo(batchId: string): void {
    void this.flow
      .undo(batchId)
      .catch((error: unknown) => this.error.set(error));
  }
}
