import { ChangeDetectionStrategy, Component, computed } from '@angular/core';
import { RnfEmptyState, RnfStateHeading } from '@rn-forge/ng-tailwind';
import { buildTrail } from './breadcrumbs';
import { currentUrl } from './current-url';
import { PageHero } from './page-hero';

/** Stands in for a screen until its epic supplies the real page. */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [PageHero, RnfEmptyState, RnfStateHeading],
  selector: 'app-placeholder-page',
  template: `
    <app-page-hero [title]="title()" />
    <rnf-empty-state>
      <h2 rnfStateHeading>Not built yet</h2>
    </rnf-empty-state>
  `,
})
export class PlaceholderPage {
  private readonly url = currentUrl();
  protected readonly title = computed(() => {
    const trail = buildTrail(new URL(this.url(), 'https://apollo.local'));
    return trail[trail.length - 1]?.label ?? '';
  });
}
