import {
  afterNextRender,
  ChangeDetectionStrategy,
  Component,
  computed,
  DestroyRef,
  ElementRef,
  inject,
  viewChild,
} from '@angular/core';
import {
  RnfButton,
  RnfMenu,
  RnfMenuItem,
  RnfMenuTrigger,
  RnfSlider,
} from '@rn-forge/ng-tailwind';
import { duration } from '../../core/format/format';
import { Viewport } from '../../core/viewport';
import { Artwork } from '../media/artwork';
import { Player } from './player';

/**
 * The player's controls and the application's one audio element, which it
 * attaches to the player for as long as it lives.
 */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    Artwork,
    RnfButton,
    RnfMenu,
    RnfMenuItem,
    RnfMenuTrigger,
    RnfSlider,
  ],
  selector: 'app-player-bar',
  host: { class: 'flex min-w-0 flex-1 items-center gap-2' },
  template: `
    <audio #audio preload="metadata"></audio>
    <app-artwork
      class="size-[38px] flex-none"
      [url]="player.current()?.artworkSrc ?? null"
      [size]="64" />
    <button
      type="button"
      rnfButton
      variant="ghost"
      size="sm"
      aria-label="Previous"
      [disabled]="!player.current()"
      (click)="player.previous()">
      <span aria-hidden="true">⏮</span>
    </button>
    <button
      type="button"
      rnfButton
      variant="ghost"
      size="sm"
      [attr.aria-label]="player.playing() ? 'Pause' : 'Play'"
      [disabled]="!player.current()"
      (click)="player.toggle()">
      <span aria-hidden="true">{{ player.playing() ? '⏸' : '▶' }}</span>
    </button>
    <button
      type="button"
      rnfButton
      variant="ghost"
      size="sm"
      aria-label="Next"
      [disabled]="player.index() >= player.queue().length - 1"
      (click)="player.next()">
      <span aria-hidden="true">⏭</span>
    </button>
    <div [class]="narrow() ? 'min-w-0 flex-1' : 'w-48 flex-none'">
      @if (player.current(); as item) {
        <div class="truncate">{{ item.title }}</div>
        <div class="truncate text-muted">{{ item.artist }}</div>
      } @else {
        <div class="truncate text-muted">No preview selected</div>
        <div class="truncate text-muted">Play a track to preview it</div>
      }
    </div>
    @if (!narrow() && player.queue().length > 1) {
      <button
        type="button"
        rnfButton
        variant="ghost"
        size="sm"
        [attr.aria-label]="
          'Queue, ' + (player.index() + 1) + ' of ' + player.queue().length
        "
        [rnfMenuTriggerFor]="queueMenu">
        {{ player.index() + 1 }}/{{ player.queue().length }}
      </button>
    }
    @if (!narrow()) {
      <rnf-slider
        class="min-w-32 flex-1"
        label="Preview position"
        [disabled]="player.duration() <= 0"
        [max]="player.duration() || 1"
        [value]="player.position()"
        [valueText]="valueText"
        (committed)="player.seek($event)" />
      <span class="w-24 flex-none tabular-nums">
        @if (player.current()) {
          {{ duration(player.position()) }} / {{ duration(player.duration()) }}
        }
      </span>
    }
    <ng-template #queueMenu>
      <rnf-menu label="Queue">
        @for (item of player.queue(); track $index) {
          <div role="none" class="flex items-center">
            <button
              type="button"
              rnfMenuItem
              class="min-w-0 flex-1"
              [attr.aria-current]="$index === player.index() ? 'true' : null"
              (triggered)="player.jump($index)">
              {{ item.title }}
            </button>
            <button
              type="button"
              rnfMenuItem
              [attr.aria-label]="'Remove ' + item.title"
              (triggered)="player.remove($index)">
              ×
            </button>
          </div>
        }
      </rnf-menu>
    </ng-template>
  `,
})
export class PlayerBar {
  protected readonly player = inject(Player);
  protected readonly duration = duration;
  private readonly viewport = inject(Viewport);
  protected readonly narrow = computed(() => this.viewport.layout() === 'tabs');
  protected readonly valueText = (seconds: number) =>
    this.player.current()
      ? `${duration(seconds)} of ${duration(this.player.duration())}`
      : 'Nothing playing';
  private readonly audio =
    viewChild.required<ElementRef<HTMLAudioElement>>('audio');

  constructor() {
    const destroyRef = inject(DestroyRef);
    afterNextRender(() =>
      destroyRef.onDestroy(this.player.attach(this.audio().nativeElement)),
    );
  }
}
