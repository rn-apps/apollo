import { ChangeDetectionStrategy, Component, input } from '@angular/core';
import { RouterLink } from '@angular/router';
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

  protected active(href: string): boolean {
    return isActiveRoute(href, this.url().split(/[?#]/)[0]);
  }
}
