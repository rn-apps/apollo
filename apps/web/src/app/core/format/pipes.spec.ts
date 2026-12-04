import { bytes, duration, quality, relative, time } from './format';
import {
  BytesPipe,
  DurationPipe,
  QualityPipe,
  RelativePipe,
  TimePipe,
} from './pipes';

describe('pipes', () => {
  it('S4.8.1: pipes', () => {
    expect(new DurationPipe().transform(83)).toBe(duration(83));
    expect(new TimePipe().transform(83.456)).toBe(time(83.456));
    expect(new BytesPipe().transform(1536)).toBe(bytes(1536));
    const q = { format: 'FLAC', bitrateKbps: null, sampleRateHz: 44100 };
    expect(new QualityPipe().transform(q)).toBe(quality(q));
    const at = new Date(Date.now() - 7200_000);
    expect(new RelativePipe().transform(at)).toBe(relative(at));
  });
});
