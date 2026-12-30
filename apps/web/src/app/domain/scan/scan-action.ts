import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  input,
  output,
  signal,
} from '@angular/core';
import { problemMessage } from '@rn-forge/ng/core';
import { RnfButton } from '@rn-forge/ng-tailwind';
import { jobsCreate } from '../../api/client';
import { LiveState } from '../../core/live/live-state';

/** The library scan button, with the reason it is disabled. */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RnfButton],
  selector: 'app-scan-action',
  host: { class: 'flex flex-wrap items-center gap-3' },
  template: `
    <button
      type="button"
      rnfButton
      variant="primary"
      data-testid="scan"
      [disabled]="disabled()"
      [attr.aria-describedby]="reason() ? 'scan-reason' : null"
      [attr.title]="reason()"
      (click)="scan()">
      Scan library
    </button>
    @if (reason(); as text) {
      <span
        id="scan-reason"
        data-testid="scan-reason"
        class="text-(--apollo-hero-muted)"
        >{{ text }}</span
      >
    }
    @if (error(); as text) {
      <span
        role="alert"
        data-testid="scan-error"
        class="text-(--apollo-hero-text)"
        >{{ text }}</span
      >
    }
  `,
})
export class ScanAction {
  private readonly live = inject(LiveState);
  private readonly submitting = signal(false);

  /** The page knows of a scan that live state does not show. */
  readonly busy = input(false);
  /** The new job's id. */
  readonly submitted = output<string>();

  protected readonly error = signal<string | null>(null);

  private readonly capability = computed(
    () => this.live.status()?.capabilities?.['library_mutation'],
  );
  private readonly scanning = computed(
    () =>
      this.busy() ||
      [...this.live.jobs().values()].some((j) => j.type === 'scan'),
  );
  protected readonly reason = computed(() => {
    const capability = this.capability();
    if (capability && !capability.available) return capability.reason;
    return this.scanning() ? 'A scan is already running' : null;
  });
  protected readonly disabled = computed(
    () =>
      this.submitting() ||
      this.scanning() ||
      this.capability()?.available !== true,
  );

  protected async scan(): Promise<void> {
    this.submitting.set(true);
    this.error.set(null);
    try {
      const { data } = await jobsCreate({
        body: { type: 'scan' },
        throwOnError: true,
      });
      this.submitted.emit(data.jobId);
    } catch (error) {
      this.error.set(problemMessage(error));
    } finally {
      this.submitting.set(false);
    }
  }
}
