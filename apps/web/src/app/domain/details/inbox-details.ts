import { bytes, duration, quality } from '../../core/format';
import { missingTags } from '../media/check-badge';
import { displayTitle } from '../media/display-title';
import { MediaItem } from '../media/media';
import { Details, Fact, fact, missingTagsProblem, Problem } from './details';

/** The required tags the panel lists, in order; the title and artist head it. */
const TAGS = [
  ['album', 'Album'],
  ['albumartist', 'Album artist'],
  ['genres', 'Genres'],
  ['composers', 'Composers'],
  ['language', 'Language'],
] as const;

function tagFact(item: MediaItem, key: string, label: string): Fact {
  const value = item.tags[key];
  const text = Array.isArray(value) ? value.join(', ') : String(value ?? '');
  return text.trim()
    ? { key, label, value: text }
    : { key, label, value: 'Missing', missing: true };
}

/** What a staged file needs before it can be promoted. */
function needs(item: MediaItem): Problem[] {
  if (item.check.state === 'unreadable') {
    return [
      {
        title: 'Unreadable',
        tone: 'danger',
        groups: [
          { facts: [fact('error', 'Reason', item.check.issues[0]?.message)] },
        ],
      },
    ];
  }
  const missing = missingTags(item.check);
  return missing.length > 0 ? [missingTagsProblem(missing)] : [];
}

/** The details of a staged inbox file: what it needs, then its tags and file. */
export function inboxDetails(item: MediaItem): Details {
  return {
    title: displayTitle(item.title, item.path),
    subtitle: item.artist || undefined,
    artworkUrl: item.artworkUrl,
    problems: needs(item),
    check: item.check.state === 'ready' ? item.check : undefined,
    facts:
      item.check.state === 'unreadable'
        ? []
        : TAGS.map(([key, label]) => tagFact(item, key, label)),
    section: {
      title: 'File',
      facts: [
        fact(
          'name',
          'File name',
          item.path.slice(item.path.lastIndexOf('/') + 1),
        ),
        fact('format', 'Format', item.quality.format),
        fact('duration', 'Length', duration(item.duration)),
        fact('quality', 'Quality', quality({ ...item.quality, format: null })),
        fact('size', 'Size', bytes(item.sizeBytes)),
        ...(item.origin?.source
          ? [fact('source', 'Source', item.origin.source)]
          : []),
        ...(item.origin?.jobId ? [fact('job', 'Job', item.origin.jobId)] : []),
      ],
    },
    actions: item.audioUrl === null ? ['edit'] : ['play', 'edit'],
  };
}
