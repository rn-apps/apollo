import {
  ChangeDetectionStrategy,
  Component,
  computed,
  input,
} from '@angular/core';
import { RouterLink } from '@angular/router';
import { buildTrail, TrailContext } from './breadcrumbs';
import { currentUrl } from './current-url';

/**
 * The page header: breadcrumb trail, title, an optional line of context
 * (`[heroMeta]`) and an optional actions slot.
 */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RouterLink],
  selector: 'app-page-hero',
  templateUrl: './page-hero.html',
})
export class PageHero {
  readonly title = input.required<string>();
  readonly context = input<TrailContext>({});
  private readonly url = currentUrl();
  protected readonly trail = computed(() =>
    buildTrail(new URL(this.url(), 'https://apollo.local'), this.context()),
  );
}
