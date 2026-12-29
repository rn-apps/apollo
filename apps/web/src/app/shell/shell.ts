import {
  ChangeDetectionStrategy,
  Component,
  computed,
  DestroyRef,
  inject,
} from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { CommandRegistry } from '@rn-forge/ng/core';
import {
  RnfCommandIcon,
  RnfCommandPalette,
  RnfCommandPaletteTrigger,
  RnfToastStack,
} from '@rn-forge/ng-tailwind';
import { LiveState } from '../core/live/live-state';
import { Viewport } from '../core/viewport';
import { BottomBar } from './bottom-bar';
import { navigationCommands, navigationIcon } from './commands';
import { currentUrl } from './current-url';
import { BUILT_SECTIONS, isActiveRoute } from './navigation';
import { Rail } from './rail';

const TAB_HREFS = ['/', '/library', '/playlists', '/jobs', '/settings'];

/** The apollo shell: rail or bottom tab bar around the routed content. */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    BottomBar,
    Rail,
    RnfCommandIcon,
    RnfCommandPalette,
    RnfCommandPaletteTrigger,
    RnfToastStack,
    RouterLink,
  ],
  selector: 'app-shell',
  templateUrl: './shell.html',
})
export class Shell {
  protected readonly commandIcon = navigationIcon;
  protected readonly layout = inject(Viewport).layout;
  private readonly url = currentUrl();
  private readonly live = inject(LiveState);
  /** How many tracks fail a check; the tab bar badges them on Settings. */
  protected readonly errors = computed(() => this.live.status()?.errors ?? 0);
  protected readonly tabs = computed(() => {
    const items = BUILT_SECTIONS.flatMap((section) => section.items);
    return TAB_HREFS.map((href) =>
      items.find((item) => item.href === href),
    ).filter((item) => item !== undefined);
  });

  constructor() {
    inject(CommandRegistry).register(
      navigationCommands(inject(Router)),
      inject(DestroyRef),
    );
  }

  protected active(href: string): boolean {
    return isActiveRoute(href, this.url().split(/[?#]/)[0]);
  }
}
