/** Placeholder shown when a value is missing or invalid. */
export const MISSING = '—';

/** Structural audio quality, satisfied by the domain's media quality. */
export interface QualityInfo {
  format: string | null;
  bitrateKbps: number | null;
  sampleRateHz: number | null;
}

type Num = number | null | undefined;

function valid(n: Num): n is number {
  return typeof n === 'number' && Number.isFinite(n) && n >= 0;
}

const pad = (n: number): string => String(n).padStart(2, '0');

const COUNT = new Intl.NumberFormat('en-US');

/** A count with its thousands separated: "12,338". */
export function grouped(n: number): string {
  return COUNT.format(n);
}

/** A count with its noun, plural but for one: "12,338 tracks". */
export function counted(n: number, noun: string): string {
  return `${grouped(n)} ${noun}${n === 1 ? '' : 's'}`;
}

/** Formats whole seconds as `m:ss` or `h:mm:ss`. */
export function duration(seconds: Num): string {
  if (!valid(seconds)) return MISSING;
  const s = Math.floor(seconds);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  return h > 0 ? `${h}:${pad(m)}:${pad(s % 60)}` : `${m}:${pad(s % 60)}`;
}

/** Formats a long total as `1d 01h`, or `1h 05m` under a day. */
export function span(seconds: Num): string {
  if (!valid(seconds)) return MISSING;
  const s = Math.floor(seconds);
  if (s >= 86400) {
    return `${Math.floor(s / 86400)}d ${pad(Math.floor((s % 86400) / 3600))}h`;
  }
  return `${Math.floor(s / 3600)}h ${pad(Math.floor((s % 3600) / 60))}m`;
}

/** Formats how long something took, in its largest units, floored. */
export function elapsed(seconds: Num): string {
  if (!valid(seconds)) return MISSING;
  if (seconds < 1) return 'under 1 s';
  if (seconds < 60) return `${Math.floor(seconds)} s`;
  if (seconds < 3600) return `${Math.floor(seconds / 60)} min`;
  const h = Math.floor(seconds / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  return m > 0 ? `${h} h ${m} min` : `${h} h`;
}

/** Formats seconds precisely as `m:ss.cc` (centiseconds floored). */
export function time(seconds: Num): string {
  if (!valid(seconds)) return MISSING;
  const cs = Math.floor(Math.round(seconds * 1000) / 10);
  const total = Math.floor(cs / 100);
  return `${Math.floor(total / 60)}:${pad(total % 60)}.${pad(cs % 100)}`;
}

/** Formats a byte count in base 1024 with a unit. */
export function bytes(value: Num): string {
  if (!valid(value)) return MISSING;
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  let size = value;
  let i = 0;
  while (size >= 1024 && i < units.length - 1) {
    size /= 1024;
    i++;
  }
  const digits = i === 0 || size >= 100 ? 0 : 1;
  return `${size.toFixed(digits)} ${units[i]}`;
}

/** Formats audio quality as `FORMAT · N kbps · N kHz`. */
export function quality(q: QualityInfo | null | undefined): string {
  if (!q) return MISSING;
  const parts: string[] = [];
  if (q.format) parts.push(q.format);
  if (valid(q.bitrateKbps) && q.bitrateKbps > 0) {
    parts.push(`${q.bitrateKbps} kbps`);
  }
  if (valid(q.sampleRateHz) && q.sampleRateHz > 0) {
    parts.push(`${q.sampleRateHz / 1000} kHz`);
  }
  return parts.length > 0 ? parts.join(' · ') : MISSING;
}

const MONTHS = 'Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec'.split(' ');

/** A `YYYY-MM-DD` date as "1 Dec", with the year when it is not `now`'s. */
export function dayMonth(iso: string, now: Date = new Date()): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso);
  if (!match) return iso;
  const [, year, month, day] = match.map(Number);
  const date = new Date(year, month - 1, day);
  const short = `${date.getDate()} ${MONTHS[date.getMonth()]}`;
  return date.getFullYear() === now.getFullYear()
    ? short
    : `${short} ${date.getFullYear()}`;
}

/** Formats a past instant relative to `now`, or its UTC date when old. */
export function relative(
  at: string | Date | null | undefined,
  now: Date = new Date(),
): string {
  if (at === null || at === undefined) return MISSING;
  const t = new Date(at).getTime();
  if (Number.isNaN(t)) return MISSING;
  const s = Math.floor((now.getTime() - t) / 1000);
  if (s < 45) return 'just now';
  if (s < 2700) return `${Math.floor(s / 60)} min ago`;
  if (s < 86400) return `${Math.floor(s / 3600)} h ago`;
  if (s < 30 * 86400) return `${Math.floor(s / 86400)} d ago`;
  return new Date(t).toISOString().slice(0, 10);
}
