import {
  ChangeDetectionStrategy,
  Component,
  computed,
  input,
  output,
} from '@angular/core';
import { RnfStatusBadge, RnfTone, RnfTooltip } from '@rn-forge/ng-tailwind';
import { MediaItem, MISSING_TAG, MissingTag } from './media';

const CHECK_BADGES: Record<
  MediaItem['check']['status'],
  { tone: RnfTone; label: string }
> = {
  ok: { tone: 'success', label: 'Checks pass' },
  warning: { tone: 'warning', label: 'Check warnings' },
  error: { tone: 'danger', label: 'Check errors' },
  unchecked: { tone: 'neutral', label: 'Not checked' },
};

/** The required tags a check says the item lacks, in its order. */
export function missingTags(check: MediaItem['check']): MissingTag[] {
  return check.issues.flatMap(({ code, field, label }) =>
    code === MISSING_TAG && field
      ? [{ key: field, label: label ?? field }]
      : [],
  );
}

/** An item's check result: a badge, or a chip per missing tag. */
@Component({
  selector: 'app-check-badge',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'contents' },
  imports: [RnfStatusBadge, RnfTooltip],
  template: `
    @switch (state()) {
      @case ('ready') {
        <rnf-status-badge tone="success" label="Ready" />
      }
      @case ('unreadable') {
        <rnf-status-badge tone="danger" label="Unreadable" />
      }
      @case ('needs-tags') {
        <ul aria-label="Missing tags" class="flex flex-wrap gap-1">
          @for (tag of shown(); track tag.key) {
            <li>
              @if (choosable()) {
                <button
                  type="button"
                  [attr.aria-label]="'Show files missing ' + tag.label"
                  (click)="pick($event, tag.key)">
                  <rnf-status-badge tone="warning" [label]="tag.label" />
                </button>
              } @else {
                <rnf-status-badge tone="warning" [label]="tag.label" />
              }
            </li>
          }
          @if (rest(); as others) {
            <li>
              <button
                type="button"
                [rnfTooltip]="others.names"
                [attr.aria-label]="'Also missing ' + others.names"
                (click)="$event.stopPropagation()">
                <rnf-status-badge tone="warning" [label]="'+' + others.count" />
              </button>
            </li>
          }
        </ul>
      }
      @default {
        <rnf-status-badge [tone]="badge().tone" [label]="badge().label" />
      }
    }
  `,
})
export class CheckBadge {
  readonly status = input<MediaItem['check']['status']>('unchecked');
  /** A staged file's state; it replaces the status's badge. */
  readonly state = input<MediaItem['check']['state'] | null>(null);
  readonly missing = input<readonly MissingTag[]>([]);
  /** How many chips to show before "+N"; null shows all. */
  readonly limit = input<number | null>(null);
  /** Whether a chip is a button that emits `choose`. */
  readonly choosable = input(false);
  /** The key of the chosen chip's field. */
  readonly choose = output<string>();

  protected readonly badge = computed(() => CHECK_BADGES[this.status()]);
  protected readonly shown = computed(() =>
    this.missing().slice(0, this.limit() ?? undefined),
  );
  /** The chips the limit leaves out, or null when there are none. */
  protected readonly rest = computed(() => {
    const others = this.missing().slice(this.shown().length);
    return others.length > 0
      ? { count: others.length, names: others.map((t) => t.label).join(', ') }
      : null;
  });

  // The grid would focus the row, and so move the panel, on the click.
  protected pick(event: Event, key: string): void {
    event.stopPropagation();
    this.choose.emit(key);
  }
}
