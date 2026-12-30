import { inject } from '@angular/core';
import { defer, from, map } from 'rxjs';
import {
  facetSummaryGet,
  type ArtistAnnotationOut,
  type FacetSummaryOut,
} from '../../api/client';
import { ARTIST_TYPES } from '../annotations/annotation-form';
import { AnnotationsApi } from '../annotations/annotations-api';
import { Details, DetailsSource, Fact, ItemTarget } from './details';
import { facetDetails } from './facet-details';

/** The annotation's filled fields; none for an unannotated artist. */
function annotationFacts(a: ArtistAnnotationOut | null): Fact[] {
  if (!a?.exists) return [];
  return [
    {
      key: 'type',
      label: 'Type',
      value: a.artistType === 'unknown' ? null : ARTIST_TYPES[a.artistType],
    },
    { key: 'nosplit', label: 'Never split', value: a.noSplit ? 'Yes' : null },
    { key: 'sortname', label: 'Sort name', value: a.sortName },
    { key: 'born', label: 'Born', value: a.born },
    { key: 'died', label: 'Died', value: a.died },
    { key: 'country', label: 'Country', value: a.country },
    { key: 'notes', label: 'Notes', value: a.notes },
  ].filter((f): f is Fact => !!f.value);
}

/** The details of one artist: the facet's counts, then the annotation. */
export function artistDetails(
  name: string,
  summary: FacetSummaryOut,
  annotation: ArtistAnnotationOut | null,
): Details {
  return {
    title: name,
    facts: [
      ...facetDetails(name, summary).facts,
      ...annotationFacts(annotation),
    ],
    actions: ['open', 'edit'],
  };
}

/** Loads an `artist` target; a failed annotation read only costs its facts. */
export function artistSource(): DetailsSource {
  const annotations = inject(AnnotationsApi);
  return {
    load: (target) => {
      const { name } = target as Extract<ItemTarget, { kind: 'artist' }>;
      return defer(() =>
        from(
          Promise.all([
            facetSummaryGet({
              path: { field: 'albumartist' },
              query: { value: name },
              throwOnError: true,
            }),
            annotations.getArtist(name).catch(() => null),
          ]),
        ),
      ).pipe(
        map(([{ data }, annotation]) => artistDetails(name, data, annotation)),
      );
    },
  };
}
