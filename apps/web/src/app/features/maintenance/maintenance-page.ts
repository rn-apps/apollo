import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  linkedSignal,
  signal,
  OnInit,
} from '@angular/core';
import {
  RnfButton,
  RnfControl,
  RnfStateBlock,
  RnfStateHeading,
  RnfToasts,
} from '@rn-forge/ng-tailwind';
import { problemMessage } from '@rn-forge/ng/core';
import {
  historyPrune,
  maintenanceCachesRebuild,
  maintenanceConfigGet,
  maintenanceGet,
  maintenanceLogGet,
  trashEmpty,
  type CleanupOut,
  type ConfigOut,
  type MaintenanceOut,
  type PlanOut,
} from '../../api/client';
import { bytes, grouped } from '../../core/format';
import { DryRunFlow } from '../../domain/dry-run/dry-run-flow';
import { PageCard } from '../../shell/page-card';
import { PageHero } from '../../shell/page-hero';
import { cleanupTitle, toCleanupPlan } from './cleanup-plan';

const NAMES: Record<string, string> = {
  state: 'State folder',
  inbox: 'Inbox',
  trash: 'Trash',
  cache: 'Cache',
  work: 'Work',
  logs: 'Logs',
  backups: 'Database backups',
  beetsDb: 'Beets database',
  apolloDb: 'Apollo database',
};

const json = (value: unknown) => JSON.stringify(value, null, 2);

type CleanupPost = (body: {
  dryRun: boolean;
  planToken?: string;
}) => Promise<PlanOut | CleanupOut>;

/** The maintenance page: storage, cleanups, logs, configuration and a cache rebuild. */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    PageCard,
    PageHero,
    RnfButton,
    RnfControl,
    RnfStateBlock,
    RnfStateHeading,
  ],
  selector: 'app-maintenance-page',
  host: { class: 'flex h-full min-h-0 flex-col' },
  template: `
    <app-page-hero title="Maintenance">
      <span heroMeta>Storage, logs and configuration</span>
      <div heroActions>
        <button
          type="button"
          rnfButton
          [disabled]="rebuilding()"
          (click)="rebuild()">
          Rebuild caches
        </button>
      </div>
    </app-page-hero>
    <div class="min-h-0 flex-1 overflow-auto px-4 py-4 md:px-8 md:py-5">
      <div class="flex flex-col gap-4">
        @if (error() !== null) {
          <rnf-state-block tone="danger" live="assertive">
            <h2 rnfStateHeading>Could not complete that</h2>
            <p>{{ message(error()) }}</p>
          </rnf-state-block>
        }
        @if (overview(); as o) {
          <app-page-card heading="Storage" [level]="2">
            <p class="px-4 pb-3 text-sm text-muted">
              The state folder includes the rest.
            </p>
            <table class="apollo-table">
              <thead>
                <tr>
                  <th scope="col">Name</th>
                  <th scope="col">Path</th>
                  <th scope="col">Files</th>
                  <th scope="col">Size</th>
                </tr>
              </thead>
              <tbody>
                @for (size of o.sizes; track size.key) {
                  <tr [attr.data-testid]="'size-' + size.key">
                    <th scope="row">{{ names[size.key] }}</th>
                    <td class="font-mono">{{ size.path }}</td>
                    <td>{{ grouped(size.files) }}</td>
                    <td>{{ bytes(size.bytes) }}</td>
                  </tr>
                }
              </tbody>
            </table>
          </app-page-card>
          <app-page-card heading="History and trash" [level]="2">
            <div class="flex flex-col items-start gap-3 px-4 pb-4">
              <p class="text-sm text-muted">
                Pruning forgets changes older than this and deletes the backups
                only they used. Emptying the trash deletes files no change
                refers to. Neither can be undone.
              </p>
              <div class="flex flex-wrap items-center gap-3">
                <input
                  rnfControl
                  type="number"
                  min="1"
                  aria-label="Older than (days)"
                  [value]="days()"
                  (input)="days.set($any($event.target).valueAsNumber)" />
                <button
                  type="button"
                  rnfButton
                  [disabled]="!daysValid()"
                  (click)="prune()">
                  Prune history
                </button>
                <button type="button" rnfButton (click)="emptyTrash()">
                  Empty trash
                </button>
              </div>
            </div>
          </app-page-card>
          <app-page-card heading="Logs" [level]="2">
            <div class="flex flex-col items-start gap-3 px-4 pb-4">
              @if (o.logs.length) {
                <div class="flex flex-wrap items-center gap-3">
                  <select
                    rnfControl
                    aria-label="Log file"
                    (change)="chosen.set($any($event.target).value)">
                    @for (log of o.logs; track log.name) {
                      <option
                        [value]="log.name"
                        [selected]="log.name === chosen()">
                        {{ log.name }} — {{ bytes(log.bytes) }}
                      </option>
                    }
                  </select>
                  <button type="button" rnfButton (click)="showLog()">
                    Show last 500 lines
                  </button>
                </div>
                @if (tail() !== null) {
                  <pre
                    aria-label="Log tail"
                    class="max-h-96 w-full overflow-auto text-xs"
                    >{{ tail() }}</pre>
                }
              } @else {
                <p class="text-muted">No log files</p>
              }
            </div>
          </app-page-card>
        }
        <app-page-card heading="Effective configuration" [level]="2">
          <div class="flex flex-col items-start gap-3 px-4 pb-4">
            <button type="button" rnfButton (click)="showConfig()">
              Show configuration
            </button>
            @if (config(); as c) {
              <h3 class="font-semibold">Apollo settings</h3>
              <pre class="w-full overflow-auto text-xs">{{
                json(c.settings)
              }}</pre>
              <h3 class="font-semibold">Beets configuration</h3>
              <pre class="w-full overflow-auto text-xs">{{
                json(c.beets)
              }}</pre>
            }
          </div>
        </app-page-card>
      </div>
    </div>
  `,
})
export class MaintenancePage implements OnInit {
  private readonly toasts = inject(RnfToasts);
  private readonly flow = inject(DryRunFlow);

  protected readonly overview = signal<MaintenanceOut | null>(null);
  protected readonly config = signal<ConfigOut | null>(null);
  protected readonly error = signal<unknown>(null);
  protected readonly rebuilding = signal(false);
  /** The prune cut-off; NaN while the field is empty. */
  protected readonly days = signal(90);
  protected readonly daysValid = computed(
    () => Number.isInteger(this.days()) && this.days() >= 1,
  );
  /** The log file to show: the first until another is chosen. */
  protected readonly chosen = linkedSignal(
    () => this.overview()?.logs[0]?.name ?? '',
  );
  /** The shown lines, dropped when another file is chosen. */
  protected readonly tail = linkedSignal<string, string | null>({
    source: this.chosen,
    computation: () => null,
  });

  protected readonly message = problemMessage;
  protected readonly names = NAMES;
  protected readonly bytes = bytes;
  protected readonly grouped = grouped;
  protected readonly json = json;

  ngOnInit(): void {
    void this.reload();
  }

  /** Fetches the storage sizes and log files again. */
  reload(): Promise<void> {
    return this.attempt(async () => {
      this.overview.set((await maintenanceGet({ throwOnError: true })).data);
    });
  }

  protected async rebuild(): Promise<void> {
    this.rebuilding.set(true);
    await this.attempt(async () => {
      await maintenanceCachesRebuild({ throwOnError: true });
      this.toasts.show({
        message: 'Caches rebuild on the next read',
        tone: 'success',
      });
    });
    this.rebuilding.set(false);
  }

  protected prune(): Promise<void> {
    const olderThanDays = this.days();
    return this.cleanUp('Prune history — cannot be undone', async (body) => {
      const answer = await historyPrune({
        body: { ...body, olderThanDays },
        throwOnError: true,
      });
      return answer.data;
    });
  }

  protected emptyTrash(): Promise<void> {
    return this.cleanUp('Empty trash — cannot be undone', async (body) => {
      return (await trashEmpty({ body, throwOnError: true })).data;
    });
  }

  /** Previews, confirms and applies one cleanup, then fetches the sizes again. */
  private cleanUp(title: string, post: CleanupPost): Promise<void> {
    return this.attempt(async () => {
      const dryRun = async () => (await post({ dryRun: true })) as PlanOut;
      // The title needs the total, so the first dry run precedes the dialog.
      let first: PlanOut | null = await dryRun();
      let failed = 0;
      const result = await this.flow.run({
        title: cleanupTitle(title, first),
        undo: false,
        preview: async () => {
          // A second preview means the first plan went stale.
          const out = first ?? (await dryRun());
          first = null;
          return toCleanupPlan(out);
        },
        apply: async (planToken) => {
          const out = (await post({ dryRun: false, planToken })) as CleanupOut;
          failed = out.failed;
          return { batchId: out.batchId };
        },
      });
      if (!result) return;
      await this.reload();
      if (failed > 0) {
        this.error.set(new Error(`${failed} files could not be removed`));
      }
    });
  }

  protected showLog(): Promise<void> {
    const name = this.chosen();
    return this.attempt(async () => {
      const { data } = await maintenanceLogGet({
        path: { name },
        query: { lines: 500 },
        throwOnError: true,
      });
      // Another file may have been chosen meanwhile.
      if (name === this.chosen()) this.tail.set(data.lines.join('\n'));
    });
  }

  protected showConfig(): Promise<void> {
    return this.attempt(async () => {
      this.config.set(
        (await maintenanceConfigGet({ throwOnError: true })).data,
      );
    });
  }

  private async attempt(action: () => Promise<void>): Promise<void> {
    this.error.set(null);
    try {
      await action();
    } catch (error) {
      this.error.set(error);
    }
  }
}
