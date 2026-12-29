import { defer, from, map } from 'rxjs';
import { albumsGet, albumTracksList, type AlbumOut } from '../../api/client';
import { duration, grouped, MISSING } from '../../core/format';
import { trackArtworkUrl } from '../media/artwork';
import { Details, DetailsSource, fact, ItemTarget } from './details';

/** The details of one album; the artwork is its first track's. */
export function albumDetails(
  album: AlbumOut,
  artworkUrl: string | null,
): Details {
  return {
    title: album.album.trim() ? album.album : MISSING,
    artworkUrl,
    facts: [
      fact('albumartist', 'Album artist', album.albumartist),
      fact('year', 'Year', album.year),
      fact('genre', 'Genre', album.genre),
      fact('tracks', 'Tracks', grouped(album.trackCount)),
      fact('discs', 'Discs', grouped(album.discCount)),
      fact('length', 'Length', duration(album.totalLength)),
      fact('formats', 'Formats', album.formats.join(', ')),
    ],
    actions: ['play', 'open', 'edit'],
  };
}

/** Loads an `album` target; a failed tracks call only costs the artwork. */
export const albumSource: DetailsSource = {
  load: (target) => {
    const { id } = target as Extract<ItemTarget, { kind: 'album' }>;
    return defer(() =>
      from(
        Promise.all([
          albumsGet({ path: { album_id: id }, throwOnError: true }),
          albumTracksList({
            path: { album_id: id },
            query: { pageSize: 1, sort: 'disc+ track+' },
            throwOnError: true,
          }).then(
            ({ data }) => data.items[0],
            () => undefined,
          ),
        ]),
      ),
    ).pipe(
      map(([{ data }, first]) =>
        albumDetails(
          data,
          first
            ? trackArtworkUrl(first.id, first.hasArtwork ?? undefined)
            : null,
        ),
      ),
    );
  },
};
