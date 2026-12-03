import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
} from '@angular/core';
import { RouterLink } from '@angular/router';
import { currentUrl } from './current-url';
import { NAV_ITEMS, isActiveRoute } from './navigation';
import { Rail } from './rail';
import { Viewport } from './viewport';

const TAB_HREFS = ['/', '/library', '/playlists', '/jobs', '/settings'];

/** The apollo shell: rail or bottom tab bar around the routed content. */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [Rail, RouterLink],
  selector: 'app-shell',
  templateUrl: './shell.html',
})
export class Shell {
  protected readonly layout = inject(Viewport).layout;
  private readonly url = currentUrl();
  protected readonly tabs = computed(() =>
    TAB_HREFS.map((href) =>
      NAV_ITEMS.find((item) => item.href === href),
    ).filter((item) => item !== undefined),
  );

  protected active(href: string): boolean {
    return isActiveRoute(href, this.url().split(/[?#]/)[0]);
  }
}
