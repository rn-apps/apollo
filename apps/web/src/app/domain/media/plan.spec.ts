import type { PlanOut } from '../../api/client';
import { toPlan } from './plan';

describe('plan', () => {
  it('S6.1.3: plan mapping', () => {
    const out: PlanOut = {
      affected: 2,
      truncated: false,
      planToken: 'tok',
      items: [
        {
          id: 7,
          path: '/m/a.mp3',
          before: { album: 'X' },
          after: { album: 'Y' },
          relocation: { from: '/m/a.mp3', to: '/m/b.mp3' },
        },
        {
          id: 8,
          path: '/m/c.mp3',
          before: { mood: null },
          after: { mood: 'calm' },
        },
      ],
      refusals: [{ id: 9, code: 'destination-exists', message: 'Held' }],
    };
    expect(toPlan(out)).toEqual({
      token: 'tok',
      items: [
        {
          target: { kind: 'track', id: 7 },
          before: { album: 'X' },
          after: { album: 'Y' },
          relocation: { from: '/m/a.mp3', to: '/m/b.mp3' },
        },
        {
          target: { kind: 'track', id: 8 },
          before: { mood: null },
          after: { mood: 'calm' },
          relocation: null,
        },
      ],
      refusals: [
        {
          target: { kind: 'track', id: 9 },
          code: 'destination-exists',
          message: 'Held',
        },
      ],
    });
  });

  it('S8.1.4: staged undo', () => {
    const plan = toPlan({
      affected: 1,
      truncated: false,
      planToken: 'tok',
      items: [{ id: 0, path: '/s/inbox/a.mp3', before: {}, after: {} }],
      refusals: [{ id: 0, code: 'changed-since', message: 'Held' }],
    });
    expect(plan.items[0].target).toEqual({
      kind: 'inbox',
      path: '/s/inbox/a.mp3',
    });
    expect(plan.refusals[0].target).toEqual({
      kind: 'inbox',
      path: 'Staged file',
    });
  });

  it('S7.4.2: noun', () => {
    const item = (path: string) => ({ id: 0, path, before: {}, after: {} });
    const out: PlanOut = {
      affected: 1,
      truncated: false,
      planToken: 'tok',
      items: [item('Artist: Sade')],
      refusals: [],
    };
    expect(toPlan(out)).toMatchObject({
      noun: 'annotation',
      affected: 1,
      items: [{ target: { kind: 'inbox', path: 'Artist: Sade' } }],
    });
    expect(
      toPlan({ ...out, items: [item('Album: Sade — Promise')] }),
    ).toMatchObject({ noun: 'annotation' });
    for (const items of [[], [item('Artist: Sade'), item('new/a.mp3')]]) {
      expect(toPlan({ ...out, items })).not.toHaveProperty('noun');
    }
  });
});
