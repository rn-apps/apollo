import { MISSING } from '../../core/format';
import { outcome, resultRows } from './job-result';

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

  it('S12.5.5: outcome', () => {
    const of = (
      state: 'succeeded' | 'failed' | 'cancelled' | 'running',
      result: Record<string, unknown> | null,
      error: string | null = null,
    ) => outcome({ state, result, error });
    expect(
      of('succeeded', { batchId: 'x', changed: 65, failed: ['a', 'b'] }),
    ).toBe('65 changed, 2 failed');
    expect(of('succeeded', { changed: 0, failed: [] })).toBe('0 changed');
    expect(of('succeeded', { ok: true, path: 'p', o: {} })).toBe(MISSING);
    expect(of('failed', null, 'boom')).toBe('boom');
    expect(of('cancelled', { changed: 1 })).toBe(MISSING);
    expect(of('running', { changed: 1 })).toBe(MISSING);
  });
});
