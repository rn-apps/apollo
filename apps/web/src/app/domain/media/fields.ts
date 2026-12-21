import { Injectable } from '@angular/core';
import { defer, map, Observable, shareReplay } from 'rxjs';
import {
  fieldsList,
  FieldDescriptor as ApiFieldDescriptor,
} from '../../api/client';
import { FieldDescriptor } from './media';

const KINDS: Record<ApiFieldDescriptor['kind'], FieldDescriptor['kind']> = {
  text: 'text',
  integer: 'number',
  list: 'list',
  boolean: 'boolean',
};

/** Maps an API field descriptor to the editor's. */
export function toFieldDescriptor(d: ApiFieldDescriptor): FieldDescriptor {
  return {
    key: d.name,
    label: d.label,
    kind: KINDS[d.kind],
    readOnly: d.readOnly ?? false,
    group: d.group,
    facet: d.facet ?? null,
    affectsPath: d.affectsPath ?? false,
  };
}

/** The API's field descriptors, fetched once per application. */
@Injectable({ providedIn: 'root' })
export class TrackFields {
  private readonly all$ = defer(() => fieldsList({ throwOnError: true })).pipe(
    map((r) => r.data.items.map(toFieldDescriptor)),
    shareReplay({ bufferSize: 1, refCount: false }),
  );

  descriptors(): Observable<FieldDescriptor[]> {
    return this.all$;
  }
}
