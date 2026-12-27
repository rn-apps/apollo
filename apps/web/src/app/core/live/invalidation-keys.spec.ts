import type { JobType } from '../../api/client';
import { JOB_INVALIDATES } from './invalidation-keys';

const ALL = Object.keys({
  scan: true,
  relocate: true,
  bulk_edit: true,
  download: true,
  replace: true,
  apple_sync: true,
  intake: true,
  artwork: true,
  check: true,
  apple_stats: true,
  trim: true,
  undo: true,
} satisfies Record<JobType, true>) as JobType[];

describe('job invalidation table', () => {
  it('S2.3.2: every job type mapped', () => {
    expect(Object.keys(JOB_INVALIDATES).sort()).toEqual([...ALL].sort());
    for (const keys of Object.values(JOB_INVALIDATES)) {
      expect(keys.length).toBeGreaterThan(0);
    }
  });

  it('S8.2.1: undo refreshes the inbox', () => {
    expect(JOB_INVALIDATES.undo).toContain('inbox');
  });
});
