import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  input,
} from '@angular/core';
import { RouterLink } from '@angular/router';
import { LiveState } from '../core/live/live-state';
import { currentUrl } from './current-url';
import { BUILT_SECTIONS, isActiveRoute } from './navigation';

const HEALTH = {
  ok: { label: 'Backend healthy', dot: 'bg-success' },
  degraded: { label: 'Backend degraded', dot: 'bg-warning' },
  error: { label: 'Backend error', dot: 'bg-danger' },
} as const;

/**
 * The primary navigation rail, with the backend's health at its foot: full, or
 * icons-only when `compact`.
 */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RouterLink],
  selector: 'app-rail',
  templateUrl: './rail.html',
})
export class Rail {
  readonly compact = input(false);
  protected readonly sections = BUILT_SECTIONS;
  private readonly url = currentUrl();
  private readonly live = inject(LiveState);
  protected readonly health = computed(() => {
    const connection = this.live.connection();
    if (connection === 'closed') {
      return { label: 'Backend offline', dot: 'bg-danger' };
    }
    if (connection === 'reconnecting') {
      return { label: 'Reconnecting…', dot: 'bg-warning' };
    }
    const health = this.live.status()?.health;
    return health
      ? HEALTH[health]
      : { label: 'Checking backend…', dot: 'bg-neutral' };
  });

  protected active(href: string): boolean {
    return isActiveRoute(href, this.url().split(/[?#]/)[0]);
  }
}
