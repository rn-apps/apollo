import { ChangeDetectionStrategy, Component, input } from '@angular/core';

/** A titled card on the settings page: the heading above the content. */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  selector: 'app-settings-card',
  host: {
    class: 'block overflow-x-auto rounded-lg border border-border bg-surface-1',
  },
  template: `
    <h3 class="px-4 py-3 font-semibold">{{ heading() }}</h3>
    <ng-content />
  `,
})
export class SettingsCard {
  readonly heading = input.required<string>();
}
