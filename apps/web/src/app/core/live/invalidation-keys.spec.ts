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
  inbox_promote: true,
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

  it('S8.4.2: promotion refreshes the library and the inbox', () => {
    expect(JOB_INVALIDATES.inbox_promote).toEqual([
      'tracks',
      'albums',
      'facets',
      'inbox',
      'audit',
      'errors',
    ]);
  });

  it('S11.1.1: check refreshes tracks', () => {
    expect(JOB_INVALIDATES.check).toEqual(['errors', 'tracks', 'albums']);
  });

  it('S11.3.2: list follows (bulk edit)', () => {
    expect(JOB_INVALIDATES.bulk_edit).toContain('errors');
  });

  it('S11.3.3: refreshes errors', () => {
    for (const type of [
      'undo',
      'trim',
      'replace',
      'artwork',
      'inbox_promote',
    ] as const) {
      expect(JOB_INVALIDATES[type]).toContain('errors');
    }
  });
});
