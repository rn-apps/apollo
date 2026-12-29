import { ChangeDetectionStrategy, Component, input } from '@angular/core';

/** A titled card on a page: the heading above the content. */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  selector: 'app-page-card',
  host: {
    class: 'block overflow-x-auto rounded-lg border bg-surface-1',
    '[class.border-border]': "tone() === 'neutral'",
    '[class.border-danger]': "tone() === 'danger'",
  },
  template: `
    @if (level() === 2) {
      <h2 class="px-4 py-3 font-semibold" [class.text-danger]="danger()">
        {{ heading() }}
      </h2>
    } @else {
      <h3 class="px-4 py-3 font-semibold" [class.text-danger]="danger()">
        {{ heading() }}
      </h3>
    }
    <ng-content />
  `,
})
export class PageCard {
  readonly heading = input.required<string>();

  /** The heading's element: 2 when the card sits right under the page's `h1`. */
  readonly level = input<2 | 3>(3);

  readonly tone = input<'neutral' | 'danger'>('neutral');

  protected danger(): boolean {
    return this.tone() === 'danger';
  }
}
