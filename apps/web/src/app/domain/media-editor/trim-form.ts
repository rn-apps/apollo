import {
  ChangeDetectionStrategy,
  Component,
  computed,
  input,
  linkedSignal,
  output,
} from '@angular/core';
import {
  RnfButton,
  RnfTimeRange,
  RnfTimeRangeValue,
} from '@rn-forge/ng-tailwind';
import { MediaItem, TrimRange } from '../media/media';

/** The trim form: a range over the item's duration; emits the range to keep. */
@Component({
  selector: 'app-media-trim-form',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RnfButton, RnfTimeRange],
  template: `
    @if (item().duration; as duration) {
      <div class="flex flex-col gap-2">
        <rnf-time-range
          [duration]="duration"
          [(value)]="range"
          [disabled]="disabled()"
          startLabel="Start"
          endLabel="End" />
        <button
          type="button"
          rnfButton
          variant="primary"
          class="self-start"
          [disabled]="disabled() || whole()"
          (click)="submit()">
          Trim
        </button>
      </div>
    } @else {
      <p>The length of this file is unknown</p>
    }
  `,
})
export class MediaTrimForm {
  readonly item = input.required<MediaItem>();
  readonly disabled = input(false);
  readonly trimmed = output<TrimRange>();

  protected readonly range = linkedSignal<MediaItem, RnfTimeRangeValue>({
    source: this.item,
    computation: (item) => ({ start: 0, end: item.duration ?? 0 }),
  });

  /** Whether the range keeps the whole file, leaving nothing to trim. */
  protected readonly whole = computed(
    () => this.range().start === 0 && this.range().end === this.item().duration,
  );

  protected submit(): void {
    const { start, end } = this.range();
    this.trimmed.emit({
      startMs: Math.round(start * 1000),
      endMs: Math.round(end * 1000),
    });
  }
}
