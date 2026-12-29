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
 * The shell's bottom bar, a card with a gutter around it: the player at the
 * start, the status cell after it, and the credit to beets at the end, from
 * 1280 px and never in the `tabs` layout. Mounting it opens the event stream.
 */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [BeetsCredit, PlayerBar, StatusCell],
  selector: 'app-bottom-bar',
  host: { class: 'block flex-none p-2' },
  template: `
    <footer
      data-testid="bottom-bar"
      class="flex items-center gap-3 rounded-lg border border-border bg-surface-1 px-3 text-xs"
      [class]="narrow() ? 'h-[46px]' : 'h-[54px]'">
      <app-player-bar />
      <app-status-cell class="ml-auto flex-none" />
      @if (!narrow()) {
        <app-beets-credit class="hidden flex-none xl:block" />
      }
    </footer>
  `,
})
export class BottomBar {
  private readonly viewport = inject(Viewport);

  protected readonly narrow = computed(() => this.viewport.layout() === 'tabs');
}
