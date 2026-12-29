import {
  bytes,
  counted,
  duration,
  elapsed,
  MISSING,
  quality,
  relative,
  time,
  grouped,
  span,
} from './format';

const bad = [null, undefined, NaN, -1, Infinity];
type Row = [number | null | undefined, string];
const missing: Row[] = bad.map((v) => [v, MISSING]);

describe('format', () => {
  it.each([
    [0, '0:00'],
    [59.9, '0:59'],
    [83, '1:23'],
    [3600, '1:00:00'],
    [3723, '1:02:03'],
    ...missing,
  ] as Row[])('S4.8.1: cases duration(%s) -> %s', (input, expected) => {
    expect(duration(input as number | null | undefined)).toBe(expected);
  });

  it.each([
    [0, '0:00.00'],
    [0.29, '0:00.29'],
    [83.456, '1:23.45'],
    [600, '10:00.00'],
    ...missing,
  ] as Row[])('S4.8.1: cases time(%s) -> %s', (input, expected) => {
    expect(time(input as number | null | undefined)).toBe(expected);
  });

  it.each([
    [0, '0 B'],
    [1023, '1023 B'],
    [1536, '1.5 KB'],
    [153600, '150 KB'],
    [1048576, '1.0 MB'],
    [1024 ** 5, '1024 TB'],
    ...missing,
  ] as Row[])('S4.8.1: cases bytes(%s) -> %s', (input, expected) => {
    expect(bytes(input as number | null | undefined)).toBe(expected);
  });

  it.each([
    [
      { format: 'FLAC', bitrateKbps: null, sampleRateHz: 44100 },
      'FLAC · 44.1 kHz',
    ],
    [
      { format: 'MP3', bitrateKbps: 320, sampleRateHz: 48000 },
      'MP3 · 320 kbps · 48 kHz',
    ],
    [{ format: '', bitrateKbps: null, sampleRateHz: null }, MISSING],
    [null, MISSING],
    [undefined, MISSING],
  ])('S4.8.1: cases quality(%j) -> %s', (input, expected) => {
    expect(quality(input)).toBe(expected);
  });

  const now = new Date('2026-12-03T12:00:00Z');
  const ago = (s: number) => new Date(now.getTime() - s * 1000);
  it.each([
    [ago(44), 'just now'],
    [ago(60), '1 min ago'],
    [ago(7200), '2 h ago'],
    [ago(3 * 86400), '3 d ago'],
    [ago(40 * 86400), '2026-10-24'],
    [new Date(now.getTime() + 5000), 'just now'],
    ['nonsense', MISSING],
    [null, MISSING],
    [undefined, MISSING],
  ])('S4.8.1: cases relative(%s) -> %s', (input, expected) => {
    expect(relative(input, now)).toBe(expected);
  });

  it('S2.9.1: counted', () => {
    expect(counted(1, 'track')).toBe('1 track');
    expect(counted(2, 'track')).toBe('2 tracks');
    expect(counted(12338, 'track')).toBe('12,338 tracks');
  });

  it('S2.9.4: elapsed', () => {
    expect(elapsed(0.4)).toBe('under 1 s');
    expect(elapsed(42)).toBe('42 s');
    expect(elapsed(125)).toBe('2 min');
    expect(elapsed(3900)).toBe('1 h 5 min');
    expect(elapsed(7200)).toBe('2 h');
    expect(elapsed(NaN)).toBe(MISSING);
  });

  it('S2.9.2: thousands (format)', () => {
    expect([999, 1000, 12338].map(grouped)).toEqual(['999', '1,000', '12,338']);
  });

  it('S12.1.2: span', () => {
    expect([0, 3900, 86399, 86400, 90000, 40 * 86400].map(span)).toEqual([
      '0h 00m',
      '1h 05m',
      '23h 59m',
      '1d 00h',
      '1d 01h',
      '40d 00h',
    ]);
    expect(span(null)).toBe(MISSING);
  });
});
