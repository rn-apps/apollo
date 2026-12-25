import { computed, Injectable, signal } from '@angular/core';
import * as queue from './queue';
import type { PlayerItem, QueueState } from './queue';

/** The part of an audio element the player drives. */
export type PlayerAudio = Pick<
  HTMLAudioElement,
  | 'src'
  | 'currentTime'
  | 'duration'
  | 'play'
  | 'pause'
  | 'removeAttribute'
  | 'addEventListener'
  | 'removeEventListener'
>;

/** `previous` restarts the current item when further in than this. */
const RESTART_AFTER_SECONDS = 3;

/**
 * The one player: a queue and the transport over an attached audio element.
 * `playing`, `position` and `duration` follow the element's events; a refused
 * start also clears `playing`.
 */
@Injectable({ providedIn: 'root' })
export class Player {
  private readonly state = signal<QueueState>(queue.EMPTY_QUEUE);
  private readonly isPlaying = signal(false);
  private readonly seconds = signal(0);
  private readonly length = signal(0);
  private audio: PlayerAudio | null = null;

  readonly queue = computed(() => this.state().items);
  readonly index = computed(() => this.state().index);
  readonly current = computed(() => queue.current(this.state()));
  readonly playing = this.isPlaying.asReadonly();
  readonly position = this.seconds.asReadonly();
  readonly duration = this.length.asReadonly();

  /** Drives `audio` until the returned function is called. */
  attach(audio: PlayerAudio): () => void {
    const listeners: Record<string, () => void> = {
      play: () => this.isPlaying.set(true),
      pause: () => this.isPlaying.set(false),
      timeupdate: () => this.seconds.set(audio.currentTime),
      durationchange: () =>
        this.length.set(Number.isFinite(audio.duration) ? audio.duration : 0),
      ended: () => {
        this.isPlaying.set(false);
        this.next();
      },
    };
    for (const [type, listener] of Object.entries(listeners)) {
      audio.addEventListener(type, listener);
    }
    this.audio = audio;
    this.load(false);
    return () => {
      for (const [type, listener] of Object.entries(listeners)) {
        audio.removeEventListener(type, listener);
      }
      if (this.audio === audio) this.audio = null;
    };
  }

  /** Replaces the queue with `items` and plays from `start`. */
  play(items: readonly PlayerItem[], start = 0): void {
    if (!items.length) return;
    this.state.set(queue.play(this.state(), items, 'now', start));
    this.load(true);
  }

  /** Adds `items`; an empty queue starts the first one. */
  enqueue(items: readonly PlayerItem[], mode: 'next' | 'append'): void {
    const wasEmpty = !this.current();
    this.state.set(queue.play(this.state(), items, mode));
    if (wasEmpty) this.load(true);
  }

  toggle(): void {
    if (!this.current()) return;
    if (this.playing()) this.audio?.pause();
    else this.start();
  }

  next(): void {
    this.move(queue.next(this.state()));
  }

  previous(): void {
    if (!this.current()) return;
    if (this.position() > RESTART_AFTER_SECONDS || this.index() === 0) {
      this.seek(0);
    } else {
      this.move(queue.previous(this.state()));
    }
  }

  jump(index: number): void {
    this.move(queue.jumpTo(this.state(), index));
  }

  remove(index: number): void {
    const before = this.state();
    const after = queue.remove(before, index);
    if (after === before) return;
    this.state.set(after);
    if (index !== before.index) return;
    if (after.items.length) {
      this.load(this.playing());
    } else {
      this.audio?.pause();
      this.audio?.removeAttribute('src');
      this.seconds.set(0);
      this.length.set(0);
    }
  }

  seek(seconds: number): void {
    if (this.audio && this.current()) this.audio.currentTime = seconds;
  }

  private move(to: QueueState): void {
    if (to.index === this.index()) return;
    this.state.set(to);
    this.load(true);
  }

  private load(autoplay: boolean): void {
    const item = this.current();
    if (!this.audio || !item) return;
    this.audio.src = item.src;
    this.seconds.set(0);
    if (autoplay) this.start();
  }

  private start(): void {
    // A source that fails to load rejects after `play`, with no `pause` event.
    this.audio?.play().catch((error: unknown) => {
      const superseded = (error as Error | null)?.name === 'AbortError';
      if (!superseded) this.isPlaying.set(false);
    });
  }
}
