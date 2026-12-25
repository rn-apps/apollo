import { TestBed } from '@angular/core/testing';
import { Player } from './player';
import { PlayerBar } from './player-bar';
import type { PlayerItem } from './queue';

const item = (id: number): PlayerItem => ({
  key: `track:${id}`,
  title: `Title ${id}`,
  artist: `Artist ${id}`,
  src: `/v1/tracks/${id}/audio`,
  artworkSrc: null,
});

describe('player bar', () => {
  beforeEach(() => {
    vi.spyOn(HTMLMediaElement.prototype, 'play').mockImplementation(() =>
      Promise.resolve(),
    );
    vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(
      () => undefined,
    );
  });
  afterEach(() => vi.restoreAllMocks());

  it('S5.6.2: bar', async () => {
    const fixture = TestBed.createComponent(PlayerBar);
    await fixture.whenStable();
    const el = fixture.nativeElement as HTMLElement;
    const player = TestBed.inject(Player);
    const button = (name: string) =>
      el.querySelector<HTMLButtonElement>(`button[aria-label="${name}"]`);

    expect(el.textContent).toContain('No preview selected');
    for (const name of ['Previous', 'Play', 'Next']) {
      expect(button(name)?.disabled).toBe(true);
    }
    expect(el.textContent).not.toContain('0:00');

    player.play([item(1)]);
    await fixture.whenStable();
    expect(el.querySelector('button[aria-label^="Queue"]')).toBeNull();
    expect(button('Next')?.disabled).toBe(true);

    player.play([item(1), item(2), item(3)], 1);
    const audio = el.querySelector('audio') as HTMLAudioElement;
    expect(audio.getAttribute('src')).toBe(item(2).src);
    Object.defineProperty(audio, 'currentTime', {
      configurable: true,
      writable: true,
      value: 83,
    });
    Object.defineProperty(audio, 'duration', {
      configurable: true,
      value: 225,
    });
    audio.dispatchEvent(new Event('timeupdate'));
    audio.dispatchEvent(new Event('durationchange'));
    await fixture.whenStable();

    expect(el.textContent).toContain('Title 2');
    expect(el.textContent).toContain('Artist 2');
    expect(el.textContent).toContain('1:23 / 3:45');
    expect(el.querySelector('img')).toBeNull();
    for (const name of ['Previous', 'Play', 'Next']) {
      expect(button(name)?.disabled).toBe(false);
    }
    const counter = button('Queue, 2 of 3');
    expect(counter?.textContent?.trim()).toBe('2/3');

    counter?.click();
    await fixture.whenStable();
    const menu = document.querySelector('[role="menu"]') as HTMLElement;
    expect(menu.getAttribute('aria-label')).toBe('Queue');
    for (const id of [1, 2, 3]) {
      expect(menu.textContent).toContain(`Title ${id}`);
    }
    expect(
      menu.querySelector('[aria-current="true"]')?.textContent?.trim(),
    ).toBe('Title 2');
    menu
      .querySelector<HTMLButtonElement>('button[aria-label="Remove Title 3"]')
      ?.click();
    await fixture.whenStable();
    expect(player.queue().map((i) => i.title)).toEqual(['Title 1', 'Title 2']);
  });

  it('S5.6.4: seek', async () => {
    const fixture = TestBed.createComponent(PlayerBar);
    await fixture.whenStable();
    const el = fixture.nativeElement as HTMLElement;
    const player = TestBed.inject(Player);
    const slider = () => el.querySelector<HTMLElement>('[role="slider"]');

    player.play([item(1)]);
    await fixture.whenStable();
    expect(slider()).toBeNull();

    const audio = el.querySelector('audio') as HTMLAudioElement;
    Object.defineProperty(audio, 'currentTime', {
      configurable: true,
      writable: true,
      value: 83,
    });
    Object.defineProperty(audio, 'duration', {
      configurable: true,
      value: 225,
    });
    audio.dispatchEvent(new Event('timeupdate'));
    audio.dispatchEvent(new Event('durationchange'));
    await fixture.whenStable();

    expect(slider()?.getAttribute('aria-label')).toBe('Preview position');
    expect(slider()?.getAttribute('aria-valuenow')).toBe('83');
    expect(slider()?.getAttribute('aria-valuemax')).toBe('225');
    expect(slider()?.getAttribute('aria-valuetext')).toBe('1:23 of 3:45');

    const seek = vi.spyOn(player, 'seek');
    slider()?.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }),
    );
    await fixture.whenStable();
    expect(seek).toHaveBeenCalledTimes(1);
    expect(seek).toHaveBeenCalledWith(84);
  });
});
