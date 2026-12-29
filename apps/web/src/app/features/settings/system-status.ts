import { DecimalPipe } from '@angular/common';
import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  linkedSignal,
  signal,
} from '@angular/core';
import {
  RnfButton,
  RnfStateBlock,
  RnfStateHeading,
  RnfStatusBadge,
} from '@rn-forge/ng-tailwind';
import { problemMessage } from '@rn-forge/ng/core';
import { refreshCreate } from '../../api/client';
import { MISSING, RelativePipe } from '../../core/format';
import type { StatusFrame } from '../../core/live/frames';
import { LiveState } from '../../core/live/live-state';
import { PageCard } from '../../shell/page-card';

const HEALTH = {
  ok: { label: 'OK', tone: 'success' },
  degraded: { label: 'Degraded', tone: 'warning' },
  error: { label: 'Error', tone: 'danger' },
} as const;

const CAPABILITY_LABELS: Record<string, string> = {
  library_mutation: 'Edit the library',
  trim: 'Trim',
  replace: 'Replace',
  download: 'Download',
  music_app: 'Music.app',
  artwork_url: 'Artwork from a URL',
};

const yesNo = (value: boolean) => (value ? 'Yes' : 'No');

const tone = (available: boolean) => (available ? 'success' : 'warning');

const onOff = (value: boolean | null) => {
  if (value === null) return 'Unknown';
  return value ? 'On' : 'Off';
};

/**
 * Whether the library, tools and worker are usable: the live status, with a
 * Refresh that probes again.
 */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    DecimalPipe,
    RelativePipe,
    RnfButton,
    RnfStateBlock,
    RnfStateHeading,
    RnfStatusBadge,
    PageCard,
  ],
  selector: 'app-system-status',
  template: `
    <section class="flex flex-col gap-4">
      <div class="flex flex-wrap items-center gap-3">
        <h2 class="text-xl font-semibold">System</h2>
        @if (health(); as h) {
          <rnf-status-badge
            data-testid="health"
            [label]="h.label"
            [tone]="h.tone" />
        }
        <button
          type="button"
          rnfButton
          data-testid="refresh"
          [disabled]="refreshing()"
          (click)="refresh()">
          Refresh
        </button>
      </div>
      @if (error() !== null) {
        <rnf-state-block tone="danger" live="assertive">
          <h2 rnfStateHeading>Could not refresh</h2>
          <p data-testid="status-error">{{ message(error()) }}</p>
        </rnf-state-block>
      }
      @if (status(); as s) {
        <app-page-card heading="Status">
          <dl class="grid gap-x-6 gap-y-4 px-4 pb-4 text-sm sm:grid-cols-3">
            <div class="col-span-full">
              <dt class="text-xs text-muted">Library root</dt>
              <dd data-testid="library-root" class="break-all">
                {{ s.libraryRoot }}
              </dd>
            </div>
            <div>
              <dt class="text-xs text-muted">Version</dt>
              <dd data-testid="version">{{ s.version }}</dd>
            </div>
            <div>
              <dt class="text-xs text-muted">Tracks</dt>
              <dd data-testid="tracks">{{ s.tracks | number }}</dd>
            </div>
            <div>
              <dt class="text-xs text-muted">Errors</dt>
              <dd data-testid="errors">{{ s.errors | number }}</dd>
            </div>
            @if (s.checks; as c) {
              <div>
                <dt class="text-xs text-muted">ID3v2.4 tags</dt>
                <dd data-testid="check-id3v24">
                  {{ yesNo(c.id3v24Enforced) }}
                </dd>
              </div>
              <div>
                <dt class="text-xs text-muted">Library folder writable</dt>
                <dd data-testid="check-writable">
                  {{ yesNo(c.libraryRootWritable) }}
                </dd>
              </div>
              <div>
                <dt class="text-xs text-muted">iCloud Sync Library</dt>
                <dd data-testid="check-icloud">
                  {{ onOff(c.icloudSyncLibrary) }}
                </dd>
              </div>
            }
          </dl>
          @if (s.checks; as c) {
            <p class="px-4 pb-4 text-xs text-muted">
              Checked {{ c.detectedAt | relative }}
            </p>
          }
        </app-page-card>
        <app-page-card heading="Tools">
          <table class="apollo-table">
            <thead>
              <tr>
                <th scope="col">Tool</th>
                <th scope="col">Available</th>
                <th scope="col">Version</th>
              </tr>
            </thead>
            <tbody>
              @for (tool of tools(); track tool.name) {
                <tr [attr.data-testid]="'tool-' + tool.name">
                  <th scope="row">{{ tool.name }}</th>
                  <td>
                    <rnf-status-badge
                      [label]="yesNo(tool.available)"
                      [tone]="tone(tool.available)" />
                  </td>
                  <td>{{ tool.version ?? missing }}</td>
                </tr>
              }
            </tbody>
          </table>
        </app-page-card>
        <app-page-card heading="Capabilities">
          <table class="apollo-table">
            <thead>
              <tr>
                <th scope="col">Capability</th>
                <th scope="col">State</th>
                <th scope="col">Reason</th>
              </tr>
            </thead>
            <tbody>
              @for (capability of capabilities(); track capability.name) {
                <tr [attr.data-testid]="'capability-' + capability.name">
                  <th scope="row">{{ capability.label }}</th>
                  <td>
                    <rnf-status-badge
                      [label]="
                        capability.available ? 'Available' : 'Unavailable'
                      "
                      [tone]="tone(capability.available)" />
                  </td>
                  <td>{{ capability.reason ?? missing }}</td>
                </tr>
              }
            </tbody>
          </table>
        </app-page-card>
      } @else {
        <p data-testid="status-waiting" class="text-muted">
          Waiting for the API
        </p>
      }
    </section>
  `,
})
export class SystemStatus {
  private readonly live = inject(LiveState);

  /** The live status, or a later refresh's answer until the next frame. */
  protected readonly status = linkedSignal<StatusFrame | null>(() =>
    this.live.status(),
  );
  protected readonly refreshing = signal(false);
  protected readonly error = signal<unknown>(null);

  protected readonly message = problemMessage;
  protected readonly missing = MISSING;
  protected readonly yesNo = yesNo;
  protected readonly onOff = onOff;
  protected readonly tone = tone;

  protected readonly health = computed(() => {
    const health = this.status()?.health;
    return health ? HEALTH[health] : null;
  });
  protected readonly tools = computed(() =>
    Object.entries(this.status()?.tools ?? {}).map(([name, tool]) => ({
      name,
      ...tool,
    })),
  );
  protected readonly capabilities = computed(() =>
    Object.entries(this.status()?.capabilities ?? {}).map(
      ([name, capability]) => ({
        name,
        label: CAPABILITY_LABELS[name] ?? name,
        ...capability,
      }),
    ),
  );

  protected async refresh(): Promise<void> {
    this.error.set(null);
    this.refreshing.set(true);
    try {
      this.status.set((await refreshCreate({ throwOnError: true })).data);
    } catch (error) {
      this.error.set(error);
    } finally {
      this.refreshing.set(false);
    }
  }
}
