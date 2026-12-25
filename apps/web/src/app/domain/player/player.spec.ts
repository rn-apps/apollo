import { TestBed } from '@angular/core/testing';
import { Player } from './player';
import type { PlayerItem } from './queue';

class FakeAudio extends EventTarget {
  src = '';
  currentTime = 0;
  duration = 0;
  readonly play = vi.fn(() => {
    this.dispatchEvent(new Event('play'));
    return Promise.resolve();
  });
  readonly pause = vi.fn(() => {
    this.dispatchEvent(new Event('pause'));
  });
  removeAttribute(name: string): void {
    if (name === 'src') this.src = '';
  }
  emit(type: string): void {
    this.dispatchEvent(new Event(type));
  }
}

const item = (id: number): PlayerItem => ({
  key: `track:${id}`,
  title: `T${id}`,
  artist: 'A',
  src: `/v1/tracks/${id}/audio`,
  artworkSrc: null,
});
const three = [item(1), item(2), item(3)];

describe('player', () => {
  let player: Player;
  let audio: FakeAudio;
  let detach: () => void;

  beforeEach(() => {
    player = TestBed.inject(Player);
    audio = new FakeAudio();
    detach = player.attach(audio);
  });

  it('S5.6.2: transport', () => {
    player.play(three);
    expect(audio.src).toBe(item(1).src);
    expect(player.playing()).toBe(true);
    player.toggle();
    expect(player.playing()).toBe(false);
    player.toggle();
    expect(player.playing()).toBe(true);
    player.next();
    expect(player.index()).toBe(1);
    expect(audio.src).toBe(item(2).src);
    player.previous();
    expect(player.index()).toBe(0);
    audio.emit('ended');
    expect(player.index()).toBe(1);
    audio.emit('ended');
    audio.emit('ended');
    expect(player.playing()).toBe(false);
    expect(player.index()).toBe(2);

    player.play([item(1), item(1)]);
    audio.play.mockClear();
    audio.emit('ended');
    expect(audio.play).toHaveBeenCalledTimes(1);
    expect(player.index()).toBe(1);
  });

  it('S5.6.2: attach late', () => {
    detach();
    player.play(three);
    const late = new FakeAudio();
    player.attach(late);
    expect(late.src).toBe(item(1).src);
    expect(late.play).not.toHaveBeenCalled();
  });

  it('S5.6.2: previous restarts', () => {
    player.play(three, 1);
    audio.currentTime = 4;
    audio.emit('timeupdate');
    player.previous();
    expect(player.index()).toBe(1);
    expect(audio.currentTime).toBe(0);
  });

  it('S5.6.2: enqueue', () => {
    player.play([item(1), item(2)]);
    audio.currentTime = 7;
    player.enqueue([item(3)], 'next');
    expect(player.queue().map((i) => i.key)).toEqual([
      'track:1',
      'track:3',
      'track:2',
    ]);
    expect(audio.src).toBe(item(1).src);
    expect(audio.currentTime).toBe(7);
  });

  it('S5.6.2: remove', () => {
    player.play(three);
    player.remove(0);
    expect(audio.src).toBe(item(2).src);
    expect(player.playing()).toBe(true);

    player.jump(1);
    player.remove(1);
    expect(audio.src).toBe(item(2).src);

    audio.duration = 9;
    audio.emit('durationchange');
    player.remove(0);
    expect(player.current()).toBeNull();
    expect(player.playing()).toBe(false);
    expect(player.position()).toBe(0);
    expect(player.duration()).toBe(0);
    expect(audio.src).toBe('');
  });

  it('S5.6.2: rejected autoplay', async () => {
    audio.play.mockImplementation(() => Promise.reject(new Error('blocked')));
    player.play(three);
    await Promise.resolve();
    expect(player.playing()).toBe(false);
  });

  it('S5.6.2: failed source', async () => {
    const failWith = (name: string) =>
      audio.play.mockImplementation(() => {
        audio.emit('play');
        return Promise.reject(new DOMException('failed', name));
      });
    failWith('NotSupportedError');
    player.play(three);
    await new Promise((r) => setTimeout(r));
    expect(player.playing()).toBe(false);

    failWith('AbortError');
    player.play(three);
    await new Promise((r) => setTimeout(r));
    expect(player.playing()).toBe(true);
  });

  it('S5.6.2: detach', () => {
    detach();
    audio.currentTime = 5;
    audio.duration = 9;
    for (const type of ['play', 'timeupdate', 'durationchange']) {
      audio.emit(type);
    }
    expect(player.playing()).toBe(false);
    expect(player.position()).toBe(0);
    expect(player.duration()).toBe(0);
  });
});
