import { ChangeDetectionStrategy, Component } from '@angular/core';

/** The credit to beets. Whoever places it decides where it shows. */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  selector: 'app-beets-credit',
  template: `
    <a
      href="https://beets.io"
      target="_blank"
      rel="noreferrer"
      class="font-data text-[10px] text-subtle hover:text-accent"
      >tag index powered by
      <strong class="font-semibold text-muted">beets</strong></a
    >
  `,
})
export class BeetsCredit {}
