import { MediaTarget } from '../media/media';
import { createFakeMediaAdapter, fakeAdapters } from './fake-media-adapter';

const track: MediaTarget = { kind: 'track', id: 42 };
const inbox: MediaTarget = { kind: 'inbox', path: 'Artist/Album/01 x.flac' };

describe('S4.1.1: fake adapters', () => {
  it('loads both kinds and errors on an unknown target', () => {
    const adapters = fakeAdapters();
    let title = '';
    adapters.track.load(track).subscribe((i) => (title = i.title));
    expect(title).toBe('So What');
    let path = '';
    adapters.inbox.load(inbox).subscribe((i) => (path = i.audioUrl ?? ''));
    expect(path).not.toBe('');
    let error: Error | undefined;
    adapters.track
      .load({ kind: 'track', id: 7 })
      .subscribe({ error: (e: Error) => (error = e) });
    expect(error?.message).toBe('not found: track:7');
  });

  it('reports capabilities per kind and updates them', () => {
    const adapters = fakeAdapters();
    const replace = adapters.inbox.capabilities(inbox)().replace;
    expect(replace.available).toBe(false);
    expect(replace.reason).toBe('Replace works on library tracks only.');
    expect(adapters.track.capabilities(track)().replace.available).toBe(true);

    const fake = createFakeMediaAdapter();
    const signal = fake.capabilities(track);
    fake.setCapabilities({ trim: { available: false, reason: 'no' } });
    expect(signal().trim.available).toBe(false);
  });

  it('plans and applies tag saves', () => {
    const fake = createFakeMediaAdapter();
    let plan;
    fake.saveTags(track, { year: 1959 }, true).subscribe((p) => (plan = p));
    expect(plan).toMatchObject({
      items: [{ target: track, after: { year: 1959 } }],
      refusals: [],
    });
    const year = () => {
      let y: unknown;
      fake.load(track).subscribe((i) => (y = i.tags['year']));
      return y;
    };
    const before = year();
    expect(before).not.toBe(1959);
    fake.saveTags(track, { year: 1959 }, false, 'plan-1').subscribe();
    expect(year()).toBe(1959);
  });

  it('returns a job for trim and records calls in order', () => {
    const fake = createFakeMediaAdapter();
    let result: unknown;
    fake
      .trim(track, { startMs: 0, endMs: 10 }, false, 'plan-1')
      .subscribe((r) => (result = r));
    expect(result).toHaveProperty('jobId');
    fake.cleanTags(track, true).subscribe();
    expect(fake.calls.map((c) => c.op)).toEqual(['trim', 'cleanTags']);
  });
});
