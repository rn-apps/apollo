import type { TrackCheckOut } from '../../api/client';
import { CheckIssue, MediaItem, MISSING_TAG, PATH_MISMATCH } from './media';

/** The checked fields' display names. */
export const LABELS: Readonly<Partial<Record<string, string>>> = {
  title: 'Title',
  album: 'Album',
  albumartist: 'Album artist',
  artist: 'Artist',
  genres: 'Genre',
  composers: 'Composer',
  language: 'Language',
  disc: 'Disc',
};

/** A track's cached check as the media editor's check. */
export function toCheck(out: TrackCheckOut): MediaItem['check'] {
  const failed = (name: TrackCheckOut['failedChecks'][number]) =>
    out.failedChecks.includes(name);
  const inconsistent = Object.keys(out.inconsistent);
  const issues: CheckIssue[] = [];
  if (failed('file_missing')) {
    issues.push({ code: 'file-missing', message: 'File missing' });
  }
  for (const field of out.missing) {
    const label = LABELS[field] ?? field;
    issues.push({
      code: MISSING_TAG,
      field,
      label,
      message: `Missing ${label}`,
    });
  }
  for (const field of inconsistent) {
    issues.push({
      code: PATH_MISMATCH,
      field,
      message: `Path disagrees: ${LABELS[field] ?? field}`,
    });
  }
  if (failed('tag_check') && !out.missing.length && !inconsistent.length) {
    issues.push({ code: 'unreadable', message: 'Tags unreadable' });
  }
  if (failed('audio_probe')) {
    issues.push({
      code: 'audio',
      message: out.error ?? 'Audio cannot be decoded',
    });
  }
  for (const key of out.leftovers) {
    issues.push({ code: 'leftover', message: `Leftover tag: ${key}` });
  }
  const status = !out.ok ? 'error' : out.leftovers.length ? 'warning' : 'ok';
  return { status, issues };
}
