import { inject, Provider } from '@angular/core';
import { forkJoin, from, map } from 'rxjs';
import { TrackCheckOut, tracksCheck } from '../../api/client';
import {
  DETAILS_SOURCES,
  DetailsSource,
  fact,
  Problem,
} from '../../domain/details/details';
import { mediaDetails } from '../../domain/details/media-details';
import { LABELS } from '../../domain/media/check-issues';
import { TrackMediaAdapter } from '../../domain/media/track-adapter';

const name = (field: string) => LABELS[field] ?? field;

/** What a track's check found, one problem per broken rule. */
export function problems(check: TrackCheckOut, path: string): Problem[] {
  const failed = (rule: TrackCheckOut['failedChecks'][number]) =>
    check.failedChecks.includes(rule);
  const mismatches = Object.entries(check.inconsistent);
  const found: Problem[] = [];
  if (failed('file_missing')) {
    found.push({
      title: 'File missing',
      tone: 'danger',
      groups: [{ facts: [fact('path', 'Expected at', path)] }],
    });
  }
  if (check.missing.length > 0) {
    found.push({
      title: 'Missing tags',
      tone: 'danger',
      groups: [
        {
          facts: check.missing.map((f) => ({
            key: f,
            label: name(f),
            value: 'Blank',
          })),
        },
      ],
    });
  }
  if (mismatches.length > 0) {
    found.push({
      title: 'Path mismatch',
      tone: 'danger',
      groups: [
        ...mismatches.map(([field, [fromTags, inPath]]) => ({
          title: name(field),
          facts: [
            fact('tags', 'From tags', fromTags),
            fact('path', 'In path', inPath),
          ],
        })),
        {
          title: 'File path',
          facts: [
            fact('expected', 'From tags', check.expectedPath),
            fact('current', 'Current', path),
          ],
        },
      ],
      hint:
        'Tags right: Relocate moves the file. ' +
        'Path right: Update tags from path.',
    });
  }
  if (failed('tag_check') && !check.missing.length && !mismatches.length) {
    found.push({
      title: 'Tags unreadable',
      tone: 'danger',
      // With an audio failure too, `error` is the audio's.
      groups: failed('audio_probe')
        ? []
        : [{ facts: [fact('error', 'Error', check.error)] }],
    });
  }
  if (failed('audio_probe')) {
    found.push({
      title: 'Audio',
      tone: 'danger',
      groups: [{ facts: [fact('error', 'Error', check.error)] }],
    });
  }
  if (check.leftovers.length > 0) {
    found.push({
      title: 'Leftover tags',
      tone: 'warning',
      groups: [{ facts: [fact('keys', 'Tags', check.leftovers.join(', '))] }],
      hint: 'Advisory only; does not fail the track.',
    });
  }
  return found;
}

/** A track's problems in place of its tags and artwork. */
export function provideCheckedDetails(): Provider {
  return {
    provide: DETAILS_SOURCES,
    useFactory: () => {
      const adapter = inject(TrackMediaAdapter);
      const track: DetailsSource = {
        load: (target) => {
          const media = target as { kind: 'track'; id: number };
          return forkJoin([
            adapter.load(media),
            from(
              tracksCheck({ path: { track_id: media.id }, throwOnError: true }),
            ),
          ]).pipe(
            map(([item, { data }]) => {
              const { title, actions } = mediaDetails(item);
              const found = problems(data, item.path);
              return {
                title,
                subtitle: item.artist,
                facts: [],
                actions,
                problems: found,
                // Fixed since the list was checked: say so.
                ...(found.length === 0 && {
                  check: { status: 'ok' as const, issues: [] },
                }),
              };
            }),
          );
        },
      };
      return { track };
    },
  };
}
