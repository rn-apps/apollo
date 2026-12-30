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

/** The primary navigation rail: full, or icons-only when `compact`. */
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
  /** How many tracks fail a check, for the Errors badge. */
  protected readonly errors = computed(() => this.live.status()?.errors ?? 0);
  protected active(href: string): boolean {
    return isActiveRoute(href, this.url().split(/[?#]/)[0]);
  }
}
