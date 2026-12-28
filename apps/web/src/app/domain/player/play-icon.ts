import { ChangeDetectionStrategy, Component, input } from '@angular/core';

/** The play icon, or the pause icon while `playing`. */
@Component({
  selector: 'app-play-icon',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'contents' },
  template: `
    <svg viewBox="0 0 24 24" aria-hidden="true" class="size-4 fill-current">
      <path
        [attr.d]="
          playing() ? 'M7 5h3.5v14H7zM13.5 5H17v14h-3.5z' : 'M8 5v14l11-7z'
        " />
    </svg>
  `,
})
export class PlayIcon {
  readonly playing = input.required<boolean>();
}
