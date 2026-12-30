import { inboxArtworkUrl, trackArtworkUrl } from '../media/artwork';
import { displayTitle } from '../media/display-title';
import { inboxAudioUrl } from '../media/inbox-adapter';
import { MediaTarget } from '../media/media';
import { encodeTarget } from '../media/target-codec';
import { MediaRow } from '../workspace/media-list';
import type { PlayerItem } from './queue';

/** A row of a track list as a queue entry; the file name stands in for a blank title. */
export function trackPlayerItem(row: MediaRow): PlayerItem {
  const { target, values } = row;
  const { id } = target as Extract<MediaTarget, { kind: 'track' }>;
  const title = String(values['title'] ?? '');
  const path = String(values['path'] ?? '');
  return {
    key: encodeTarget(target),
    title: displayTitle(title, path),
    artist: String(values['artist'] ?? ''),
    src: `/v1/tracks/${id}/audio`,
    artworkSrc: trackArtworkUrl(id, values['has_artwork']),
  };
}

/** A row of any list as a queue entry. */
export function playerItem(row: MediaRow): PlayerItem {
  const { target, values } = row;
  if (target.kind === 'track') return trackPlayerItem(row);
  const title = String(values['title'] ?? '');
  return {
    key: encodeTarget(target),
    title: displayTitle(title, target.path),
    artist: String(values['artist'] ?? ''),
    src: inboxAudioUrl(target.path),
    artworkSrc: inboxArtworkUrl(target.path, values['has_artwork']),
  };
}
