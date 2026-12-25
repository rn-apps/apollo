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
});
