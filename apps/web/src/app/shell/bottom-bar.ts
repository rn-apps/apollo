import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
} from '@angular/core';
import { Viewport } from '../core/viewport';
import { PlayerBar } from '../domain/player/player-bar';
import { BeetsCredit } from './beets-credit';
import { StatusCell } from './status-cell';

/**
 * The shell's bottom bar, a card with a gutter around it below 820 px and
 * flush with the window from there up: the player at the start, the status cell
 * after it, and the credit to beets at the end, from 1280 px and never in the
 * `tabs` layout. Mounting it opens the event stream.
 */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [BeetsCredit, PlayerBar, StatusCell],
  selector: 'app-bottom-bar',
  host: { class: 'block flex-none', '[class.p-2]': 'narrow()' },
  template: `
    <footer
      data-testid="bottom-bar"
      class="flex items-center border-border bg-surface-1 text-xs"
      [class]="
        narrow()
          ? 'h-[46px] gap-3 rounded-lg border px-3'
          : 'h-[54px] border-t pl-3'
      ">
      <app-player-bar [class]="narrow() ? '' : 'pr-3'" />
      <app-status-cell class="ml-auto flex-none" [class]="statusClass()" />
      @if (!narrow()) {
        <app-beets-credit
          class="hidden flex-none items-center self-stretch border-l border-border px-3 xl:flex" />
      }
    </footer>
  `,
})
export class BottomBar {
  private readonly viewport = inject(Viewport);

  protected readonly narrow = computed(() => this.viewport.layout() === 'tabs');
  protected readonly full = computed(() => this.viewport.layout() === 'full');
  protected readonly statusClass = computed(() => {
    if (this.narrow()) return '';
    const divided = 'self-stretch border-l border-border px-3';
    return this.full() ? `${divided} min-w-56 justify-center` : divided;
  });
}
