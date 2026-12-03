import { ChangeDetectionStrategy, Component, computed } from '@angular/core';
import { buildTrail } from './breadcrumbs';
import { currentUrl } from './current-url';
import { PageHero } from './page-hero';

/** Stands in for a screen until its epic supplies the real page. */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [PageHero],
  selector: 'app-placeholder-page',
  template: '<app-page-hero [title]="title()" />',
})
export class PlaceholderPage {
  private readonly url = currentUrl();
  protected readonly title = computed(() => {
    const trail = buildTrail(new URL(this.url(), 'http://apollo.local'));
    return trail[trail.length - 1]?.label ?? '';
  });
}
