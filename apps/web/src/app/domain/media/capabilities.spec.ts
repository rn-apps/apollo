import type { CapabilityOut } from '../../api/client';
import type { StatusFrame } from '../../core/live/frames';
import { mediaCapabilities, WAITING_FOR_API } from './capabilities';

const ON: CapabilityOut = { available: true, reason: null };
const off = (reason: string): CapabilityOut => ({ available: false, reason });

function status(overrides: Record<string, CapabilityOut> = {}): StatusFrame {
  return {
    worker: { state: 'running', held: 0 },
    capabilities: {
      library_mutation: ON,
      trim: ON,
      replace: ON,
      ...overrides,
    },
  };
}

describe('mediaCapabilities', () => {
  it('S12.2.2: mapping', () => {
    const reason = 'iCloud Sync Library is active';
    const caps = mediaCapabilities(status({ library_mutation: off(reason) }));
    const unavailable = { available: false, reason };

    expect(caps).toEqual({
      tags: unavailable,
      clean: unavailable,
      artwork: unavailable,
      trim: unavailable,
      replace: unavailable,
      check: { available: true },
    });
  });

  it('S12.2.2: tool missing', () => {
    const reason = 'ffmpeg and ffprobe are required';
    const caps = mediaCapabilities(status({ trim: off(reason) }));
    const available = { available: true };

    expect(caps).toEqual({
      tags: available,
      clean: available,
      artwork: available,
      trim: { available: false, reason },
      replace: available,
      check: available,
    });
  });

  it('S12.2.2: before status', () => {
    const waiting = { available: false, reason: WAITING_FOR_API };

    expect(WAITING_FOR_API).toBe('Waiting for the API');
    expect(mediaCapabilities(null)).toEqual({
      tags: waiting,
      clean: waiting,
      artwork: waiting,
      trim: waiting,
      replace: waiting,
      check: { available: true },
    });
  });
});
