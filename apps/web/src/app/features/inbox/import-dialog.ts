import { DialogRef } from '@angular/cdk/dialog';
import {
  ChangeDetectionStrategy,
  Component,
  computed,
  DestroyRef,
  inject,
  signal,
} from '@angular/core';
import {
  hasProblemType,
  LocalStorageService,
  problemMessage,
} from '@rn-forge/ng/core';
import {
  RnfButton,
  RnfControl,
  RnfField,
  RnfModal,
  RnfModalActions,
  RnfModalTitle,
} from '@rn-forge/ng-tailwind';
import { intakeCreate, IntakePlanOut, JobSubmitted } from '../../api/client';
import { loadRecentFolders, rememberFolders } from './recent-folders';

const WAIT_MS = 400;
const SHOWN = 5;
const STALE_NOTICE = 'The files changed. Check and import again.';

/** The paths in `text`: one per line, trimmed, without blanks or repeats. */
const parsePaths = (text: string): string[] => [
  ...new Set(
    text
      .split('\n')
      .map((line) => line.trim())
      .filter((line) => line !== ''),
  ),
];

/** `value` bytes in base 1000, as MB or GB. */
const size = (value: number): string =>
  value >= 1e9
    ? `${(value / 1e9).toFixed(1)} GB`
    : `${(value / 1e6).toFixed(1)} MB`;

const files = (count: number): string =>
  count === 1 ? '1 file' : `${count} files`;

/** Takes paths, shows what they hold and starts the copy. Closes with the job id, or null. */
@Component({
  selector: 'app-import-dialog',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    RnfButton,
    RnfControl,
    RnfField,
    RnfModal,
    RnfModalActions,
    RnfModalTitle,
  ],
  template: `
    <rnf-modal>
      <h2 rnfModalTitle>Import file or folder</h2>
      <rnf-field
        label="Paths"
        hint="One file or folder per line"
        [error]="error()">
        <textarea
          rnfControl
          rows="4"
          class="w-full"
          [value]="text()"
          [readOnly]="applying()"
          (input)="edit($any($event.target).value)"></textarea>
      </rnf-field>
      @if (recent.length > 0) {
        <section data-testid="recent">
          <h3>Recent</h3>
          <div class="flex flex-wrap gap-2">
            @for (path of recent; track path) {
              <button
                type="button"
                rnfButton
                [disabled]="applying()"
                (click)="add(path)">
                {{ path }}
              </button>
            }
          </div>
        </section>
      }
      @if (notice(); as message) {
        <p role="status">{{ message }}</p>
      }
      <div aria-live="polite">
        @if (looking()) {
          <p>Looking…</p>
        } @else if (plan(); as found) {
          @if (found.fileCount === 0) {
            <p>No audio files found</p>
          } @else {
            <p>{{ summary() }}</p>
            <ul>
              @for (name of names(); track $index) {
                <li>{{ name }}</li>
              }
            </ul>
            @if (found.fileCount > names().length) {
              <p>and {{ found.fileCount - names().length }} more</p>
            }
          }
        }
      </div>
      <div rnfModalActions class="flex gap-2">
        <button type="button" rnfButton (click)="ref.close(null)">
          Cancel
        </button>
        <button
          type="button"
          rnfButton
          variant="primary"
          [disabled]="!ready() || applying()"
          (click)="apply()">
          {{ label() }}
        </button>
      </div>
    </rnf-modal>
  `,
})
export class ImportDialog {
  protected readonly ref = inject<DialogRef<string | null>>(DialogRef);
  private readonly storage = inject(LocalStorageService);

  protected readonly recent = loadRecentFolders(this.storage);
  protected readonly text = signal('');
  /** The plan of the paths as they are now. */
  protected readonly plan = signal<IntakePlanOut | null>(null);
  protected readonly looking = signal(false);
  protected readonly applying = signal(false);
  protected readonly error = signal<string | null>(null);
  protected readonly notice = signal<string | null>(null);

  protected readonly ready = computed(() => (this.plan()?.fileCount ?? 0) > 0);
  protected readonly label = computed(() =>
    this.ready() ? `Import ${files(this.plan()!.fileCount)}` : 'Import',
  );
  protected readonly summary = computed(() => {
    const plan = this.plan()!;
    return `${files(plan.fileCount)}, ${size(plan.totalSize)}`;
  });
  protected readonly names = computed(() =>
    (this.plan()?.files ?? [])
      .slice(0, SHOWN)
      .map(({ path }) => path.slice(path.lastIndexOf('/') + 1)),
  );

  private paths: string[] = [];
  private timer: ReturnType<typeof setTimeout> | undefined;
  /** Counts the changes and requests; an answer to an older one is dropped. */
  private latest = 0;

  constructor() {
    inject(DestroyRef).onDestroy(() => this.drop());
  }

  protected add(path: string): void {
    if (parsePaths(this.text()).includes(path)) return;
    const text = this.text().trimEnd();
    this.edit(text ? `${text}\n${path}` : path);
  }

  protected edit(text: string): void {
    this.text.set(text);
    const paths = parsePaths(text);
    // Blank lines and spaces change nothing that was asked.
    if (paths.join('\n') === this.paths.join('\n')) return;
    this.paths = paths;
    this.drop();
    this.plan.set(null);
    this.looking.set(false);
    this.error.set(null);
    this.notice.set(null);
    if (paths.length > 0) {
      this.timer = setTimeout(() => void this.preview(), WAIT_MS);
    }
  }

  protected async apply(): Promise<void> {
    const paths = this.paths;
    const planToken = this.plan()!.planToken;
    this.applying.set(true);
    this.error.set(null);
    this.notice.set(null);
    try {
      const { data } = await intakeCreate({
        body: { paths, dryRun: false, planToken },
        throwOnError: true,
      });
      rememberFolders(this.storage, paths);
      this.ref.close((data as JobSubmitted).jobId);
    } catch (error) {
      if (hasProblemType(error, '/problems/plan-stale')) {
        this.notice.set(STALE_NOTICE);
        void this.preview();
      } else {
        this.error.set(problemMessage(error));
      }
    } finally {
      this.applying.set(false);
    }
  }

  /** Forgets the pending request and any answer still to come. */
  private drop(): void {
    clearTimeout(this.timer);
    this.latest++;
  }

  private async preview(): Promise<void> {
    const asked = ++this.latest;
    this.plan.set(null);
    this.looking.set(true);
    try {
      const { data } = await intakeCreate({
        body: { paths: this.paths, dryRun: true },
        throwOnError: true,
      });
      if (asked !== this.latest) return;
      this.plan.set(data as IntakePlanOut);
    } catch (error) {
      if (asked !== this.latest) return;
      this.error.set(problemMessage(error));
    }
    this.looking.set(false);
  }
}
