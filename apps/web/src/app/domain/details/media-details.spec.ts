import type { MediaItem } from '../media/media';
import { fakeItems } from '../testing/fake-media-adapter';
import { mediaDetails } from './media-details';

describe('media details', () => {
  const staged = fakeItems()[1];
  const facts = (item: MediaItem) =>
    mediaDetails(item).facts.map((f) => [f.key, f.label, f.value]);
  const keys = (item: MediaItem) => mediaDetails(item).facts.map((f) => f.key);

  it('S9.1.2: details', () => {
    const origin = { source: 'https://example.com/v', jobId: 'j1' };
    expect(facts({ ...staged, origin }).slice(-3)).toEqual([
      ['path', 'Path', staged.path],
      ['source', 'Source', 'https://example.com/v'],
      ['job', 'Job', 'j1'],
    ]);
    expect(keys(staged).slice(-1)[0]).toBe('path');
    expect(
      keys({ ...staged, origin: { source: null, jobId: null } }).slice(-1)[0],
    ).toBe('path');
  });
});
