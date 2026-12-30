import {
  ChangeDetectionStrategy,
  Component,
  computed,
  effect,
  inject,
  input,
  signal,
  untracked,
} from '@angular/core';
import {
  RnfButton,
  RnfStateBlock,
  RnfStateHeading,
  RnfStatusBadge,
} from '@rn-forge/ng-tailwind';
import { injectInvalidation, problemMessage } from '@rn-forge/ng/core';
import {
  auditList,
  type AuditBatchOut,
  type AuditEntryOut,
} from '../../api/client';
import type { ApolloKey } from '../../core/live/invalidation-keys';
import { formatValue } from '../../domain/dry-run/diff';
import type { TagValue } from '../../domain/media/media';
import { opLabel } from './op-label';

const PAGE_SIZE = 100;

/** The path line of an entry: a move as "before → after". */
function paths({ pathBefore, pathAfter }: AuditEntryOut): string | null {
  return pathBefore && pathAfter && pathBefore !== pathAfter
    ? `${pathBefore} → ${pathAfter}`
    : (pathAfter ?? pathBefore);
}

/** One "field: before → after" line per tag whose value the entry changed. */
function tagLines({ tagsBefore, tagsAfter }: AuditEntryOut): string[] {
  const fields = new Set([
    ...Object.keys(tagsBefore ?? {}),
    ...Object.keys(tagsAfter ?? {}),
  ]);
  return Array.from(fields)
    .sort((a, b) => a.localeCompare(b))
    .flatMap((field) => {
      const before = (tagsBefore?.[field] ?? null) as TagValue;
      const after = (tagsAfter?.[field] ?? null) as TagValue;
      return JSON.stringify(before) === JSON.stringify(after)
        ? []
        : [`${field}: ${formatValue(before)} → ${formatValue(after)}`];
    });
}

/** The entries of one audit batch, read only. */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RnfButton, RnfStateBlock, RnfStateHeading, RnfStatusBadge],
  selector: 'app-batch-entries',
  host: { class: 'flex flex-col gap-3' },
  template: `
    @for (entry of entries(); track entry.id) {
      <div data-testid="batch-entry" class="flex flex-col gap-1 text-sm">
        <div class="flex flex-wrap items-center gap-2">
          <span class="font-semibold">{{ label(entry.op) }}</span>
          @if (entry.state === 'failed') {
            <rnf-status-badge label="Failed" tone="danger" />
          }
          @if (entry.undoneAt) {
            <span class="text-muted">Undone</span>
          }
        </div>
        @if (paths(entry); as path) {
          <p class="break-all text-muted">{{ path }}</p>
        }
        @for (line of tagLines(entry); track line) {
          <p class="wrap-anywhere">{{ line }}</p>
        }
        @if (entry.error) {
          <p class="wrap-anywhere text-danger">{{ entry.error }}</p>
        }
        @if (entry.undoError) {
          <p class="wrap-anywhere text-danger">{{ entry.undoError }}</p>
        }
      </div>
    }
    @if (error() !== null) {
      <rnf-state-block tone="danger" live="assertive">
        <h2 rnfStateHeading>Could not load the changes</h2>
        <p>{{ message(error()) }}</p>
      </rnf-state-block>
    } @else if (token()) {
      <button
        type="button"
        rnfButton
        class="self-start"
        [disabled]="loading()"
        (click)="load()">
        Load more
      </button>
    }
  `,
})
export class BatchEntries {
  readonly batch = input.required<AuditBatchOut>();

  private readonly id = computed(() => this.batch().batchId);
  protected readonly entries = signal<readonly AuditEntryOut[]>([]);
  protected readonly token = signal<string | null>(null);
  protected readonly loading = signal(false);
  protected readonly error = signal<unknown>(null);
  protected readonly message = problemMessage;
  protected readonly label = opLabel;
  protected readonly paths = paths;
  protected readonly tagLines = tagLines;

  /** The number of the last fetch started; only it may answer. */
  private last = 0;

  constructor() {
    const invalidation = injectInvalidation<ApolloKey>();
    effect(() => {
      this.id();
      // An undo marks entries, so they are read again.
      invalidation.version('audit');
      untracked(() => {
        this.entries.set([]);
        this.token.set(null);
        this.error.set(null);
        this.load();
      });
    });
  }

  protected load(): void {
    const request = ++this.last;
    this.loading.set(true);
    auditList({
      query: {
        batchId: this.id(),
        pageSize: PAGE_SIZE,
        pageToken: this.token() ?? undefined,
      },
      throwOnError: true,
    }).then(
      ({ data }) => {
        if (request !== this.last) return;
        this.entries.update((entries) => [...entries, ...data.items]);
        this.token.set(data.nextPageToken);
        this.loading.set(false);
      },
      (error: unknown) => {
        if (request !== this.last) return;
        this.error.set(error);
        this.loading.set(false);
      },
    );
  }
}
