import { MISSING } from '../../core/format';
import type { MediaItem } from '../media/media';
import { fakeItems } from '../testing/fake-media-adapter';
import { inboxDetails } from './inbox-details';

describe('media details', () => {
  const staged = fakeItems()[1];
  const facts = (item: MediaItem) =>
    inboxDetails(item).section!.facts.map((f) => [f.key, f.label, f.value]);
  const keys = (item: MediaItem) =>
    inboxDetails(item).section!.facts.map((f) => f.key);

  it('S9.1.2: details', () => {
    const origin = { source: 'https://example.com/v', jobId: 'j1' };
    expect(facts({ ...staged, origin }).slice(-3)).toEqual([
      ['size', 'Size', MISSING],
      ['source', 'Source', 'https://example.com/v'],
      ['job', 'Job', 'j1'],
    ]);
    expect(keys(staged).slice(-1)[0]).toBe('size');
    expect(
      keys({ ...staged, origin: { source: null, jobId: null } }).slice(-1)[0],
    ).toBe('size');
  });
});
