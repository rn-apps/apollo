import {
  ChangeDetectionStrategy,
  Component,
  computed,
  input,
} from '@angular/core';
import { RnfStatusBadge, RnfTone } from '@rn-forge/ng-tailwind';
import type { MediaItem } from './media';

const CHECK_BADGES: Record<
  MediaItem['check']['status'],
  { tone: RnfTone; label: string }
> = {
  ok: { tone: 'success', label: 'Checks pass' },
  warning: { tone: 'warning', label: 'Check warnings' },
  error: { tone: 'danger', label: 'Check errors' },
  unchecked: { tone: 'neutral', label: 'Not checked' },
};

/** An item's check result as a badge. */
@Component({
  selector: 'app-check-badge',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'contents' },
  imports: [RnfStatusBadge],
  template: `<rnf-status-badge
    [tone]="badge().tone"
    [label]="badge().label" />`,
})
export class CheckBadge {
  readonly status = input.required<MediaItem['check']['status']>();
  protected readonly badge = computed(() => CHECK_BADGES[this.status()]);
}
