import { defer, from, map } from 'rxjs';
import {
  albumsGet,
  albumTracksList,
  type AlbumAnnotationOut,
  type AlbumOut,
} from '../../api/client';
import { duration, grouped, MISSING } from '../../core/format';
import { AnnotationsApi } from '../annotations/annotations-api';
import { trackArtworkUrl } from '../media/artwork';
import { Details, DetailsSource, Fact, fact, ItemTarget } from './details';

// It injects nothing, and `albumSource` is built outside an injector.
const annotations = new AnnotationsApi();

/** The annotation's filled fields; none for an unannotated album. */
function annotationFacts(a: AlbumAnnotationOut | null): Fact[] {
  if (!a?.exists) return [];
  return [
    { key: 'edition', label: 'Edition', value: a.edition },
    {
      key: 'catalognumber',
      label: 'Catalogue number',
      value: a.catalogNumber,
    },
    { key: 'purchased', label: 'Purchased', value: a.purchasedAt },
    { key: 'notes', label: 'Notes', value: a.notes },
  ].filter((f): f is Fact => !!f.value);
}

/** The details of one album; the artwork is its first track's. */
export function albumDetails(
  album: AlbumOut,
  artworkUrl: string | null,
  annotation: AlbumAnnotationOut | null = null,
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
      ...annotationFacts(annotation),
    ],
    actions: ['play', 'open', 'edit'],
  };
}

/** An album with its annotation; a failed annotation read only costs its facts. */
async function fetchAlbum(id: string) {
  const { data } = await albumsGet({
    path: { album_id: id },
    throwOnError: true,
  });
  const annotation = data.annotationKey
    ? await annotations.getAlbum(data.annotationKey).catch(() => null)
    : null;
  return { data, annotation };
}

/** Loads an `album` target; a failed tracks call only costs the artwork. */
export const albumSource: DetailsSource = {
  load: (target) => {
    const { id } = target as Extract<ItemTarget, { kind: 'album' }>;
    return defer(() =>
      from(
        Promise.all([
          fetchAlbum(id),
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
      map(([{ data, annotation }, first]) =>
        albumDetails(
          data,
          first
            ? trackArtworkUrl(first.id, first.hasArtwork ?? undefined)
            : null,
          annotation,
        ),
      ),
    );
  },
};
