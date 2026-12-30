import {
  readFilters,
  writeFilters,
} from '../../domain/workspace/query-filters';
import { JOB_FIELDS } from './job-fields';

describe('job fields', () => {
  it('S12.5.7: form', () => {
    const next = {
      type: 'scan',
      status: 'failed',
      error: 'no space',
      queued: '2026-12-01..2026-12-15',
    };
    const q = writeFilters('started:2026-12-01', next, 'beets', JOB_FIELDS);
    expect(q).toBe(
      "started:2026-12-01 type:'scan' status:'failed' error:'no space' " +
        "queued:'2026-12-01..2026-12-15'",
    );
    expect(readFilters(q, 'beets', JOB_FIELDS)).toEqual(next);
    expect(writeFilters(q, {}, 'beets', JOB_FIELDS)).toBe('started:2026-12-01');
  });
});
