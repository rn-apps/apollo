import { trackArtworkUrl } from '../media/artwork';
import { displayTitle } from '../media/display-title';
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
