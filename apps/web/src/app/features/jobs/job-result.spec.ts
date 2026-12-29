import { MISSING } from '../../core/format';
import { resultRows } from './job-result';

describe('job result', () => {
  it('S2.9.4: result (rows)', () => {
    expect(
      resultRows({
        added: 12338,
        batchId: 12338,
        ok: true,
        note: null,
        failed: [{ id: 1 }],
      }),
    ).toEqual([
      { key: 'added', label: 'Added', text: '12,338', json: null },
      { key: 'batchId', label: 'Batch id', text: '12338', json: null },
      { key: 'ok', label: 'Ok', text: 'Yes', json: null },
      { key: 'note', label: 'Note', text: MISSING, json: null },
      {
        key: 'failed',
        label: 'Failed',
        text: null,
        json: JSON.stringify([{ id: 1 }], null, 2),
      },
    ]);
  });
});
