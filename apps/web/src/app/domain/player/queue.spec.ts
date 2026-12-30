import {
  current,
  EMPTY_QUEUE,
  jumpTo,
  next,
  play,
  previous,
  remove,
  type PlayerItem,
} from './queue';

const item = (id: number): PlayerItem => ({
  key: `track:${id}`,
  title: `T${id}`,
  artist: 'A',
  src: `/v1/tracks/${id}/audio`,
  artworkSrc: null,
});
const ids = (state: { items: readonly PlayerItem[] }): string[] =>
  state.items.map((i) => i.key);

describe('S5.6.2: queue', () => {
  it('starts immediately when the queue is empty, whatever the mode', () => {
    for (const mode of ['now', 'next', 'append'] as const) {
      const state = play(EMPTY_QUEUE, [item(1), item(2)], mode);
      expect(ids(state)).toEqual(['track:1', 'track:2']);
      expect(current(state)?.key).toBe('track:1');
    }
  });

  it('replaces the whole queue on "now"', () => {
    const loaded = play(EMPTY_QUEUE, [item(1), item(2)], 'now');
    const replaced = play(loaded, [item(7), item(8)], 'now');
    expect(ids(replaced)).toEqual(['track:7', 'track:8']);
    expect(current(replaced)?.key).toBe('track:7');
  });

  it('starts at the clicked row while keeping earlier rows reachable', () => {
    const state = play(EMPTY_QUEUE, [item(1), item(2), item(3)], 'now', 2);
    expect(current(state)?.key).toBe('track:3');
    expect(current(previous(state))?.key).toBe('track:2');
  });

  it('clamps an out-of-range start rather than emptying the queue', () => {
    const items = [item(1), item(2)];
    expect(current(play(EMPTY_QUEUE, items, 'now', 99))?.key).toBe('track:2');
    expect(current(play(EMPTY_QUEUE, items, 'now', -5))?.key).toBe('track:1');
  });

  it('inserts after the current item on "next" without changing what plays', () => {
    const loaded = play(EMPTY_QUEUE, [item(1), item(2), item(3)], 'now', 1);
    const queued = play(loaded, [item(9)], 'next');
    expect(ids(queued)).toEqual(['track:1', 'track:2', 'track:9', 'track:3']);
    expect(current(queued)?.key).toBe('track:2');
  });

  it('appends to the end on "append"', () => {
    const loaded = play(EMPTY_QUEUE, [item(1), item(2)], 'now');
    expect(ids(play(loaded, [item(5)], 'append'))).toEqual([
      'track:1',
      'track:2',
      'track:5',
    ]);
  });

  it('keeps path-backed and catalog targets unambiguous in a mixed queue', () => {
    const inbox: PlayerItem = {
      key: 'inbox:job-1/song.mp3',
      title: 'song.mp3',
      artist: 'job-1',
      src: '/v1/inbox/audio?path=job-1%2Fsong.mp3',
      artworkSrc: null,
    };
    const state = play(EMPTY_QUEUE, [item(1), inbox], 'now');
    expect(state.items.map((entry) => [entry.key, entry.src])).toEqual([
      ['track:1', '/v1/tracks/1/audio'],
      ['inbox:job-1/song.mp3', '/v1/inbox/audio?path=job-1%2Fsong.mp3'],
    ]);
  });

  it('ignores an empty request', () => {
    const loaded = play(EMPTY_QUEUE, [item(1)], 'now');
    expect(play(loaded, [], 'now')).toBe(loaded);
  });

  it('advances and steps back without wrapping', () => {
    const loaded = play(EMPTY_QUEUE, [item(1), item(2)], 'now');
    expect(current(next(loaded))?.key).toBe('track:2');
    expect(current(next(next(loaded)))?.key).toBe('track:2');
    expect(current(previous(loaded))?.key).toBe('track:1');
  });

  it('jumps to a clamped position', () => {
    const loaded = play(EMPTY_QUEUE, [item(1), item(2), item(3)], 'now');
    expect(current(jumpTo(loaded, 2))?.key).toBe('track:3');
    expect(current(jumpTo(loaded, 99))?.key).toBe('track:3');
  });

  it('reports no current item for an empty queue', () => {
    expect(current(EMPTY_QUEUE)).toBeNull();
  });

  it('keeps the same item playing when something before it goes', () => {
    const loaded = play(EMPTY_QUEUE, [item(1), item(2), item(3)], 'now', 2);
    const trimmed = remove(loaded, 0);
    expect(ids(trimmed)).toEqual(['track:2', 'track:3']);
    expect(current(trimmed)?.key).toBe('track:3');
  });

  it('lets the following item take over when the current one goes', () => {
    const loaded = play(EMPTY_QUEUE, [item(1), item(2), item(3)], 'now', 1);
    const trimmed = remove(loaded, 1);
    expect(ids(trimmed)).toEqual(['track:1', 'track:3']);
    expect(current(trimmed)?.key).toBe('track:3');
  });

  it('clamps to the last item when the current one was last', () => {
    const loaded = play(EMPTY_QUEUE, [item(1), item(2)], 'now', 1);
    expect(current(remove(loaded, 1))?.key).toBe('track:1');
  });

  it('empties cleanly and ignores an out-of-range index', () => {
    const loaded = play(EMPTY_QUEUE, [item(1)], 'now');
    expect(remove(loaded, 0)).toEqual(EMPTY_QUEUE);
    expect(remove(loaded, 5)).toBe(loaded);
  });
});
