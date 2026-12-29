import type { AlbumOut } from '../../api/client';
import { counted } from '../../core/format';

/** The muted line under an album's name in the phone layout. */
export function albumLine(album: AlbumOut): string {
  return [album.albumartist, album.year, counted(album.trackCount, 'track')]
    .filter((part) => part !== null && part !== undefined && part !== '')
    .join(' · ');
}
