import { WritableSignal } from '@angular/core';
import { linkedQueryParam } from 'ngxtension/linked-query-param';

export interface UrlState {
  q: WritableSignal<string | null>;
  sort: WritableSignal<string | null>;
  view: WritableSignal<string | null>;
  item: WritableSignal<string | null>;
  genre: WritableSignal<string | null>;
  artist: WritableSignal<string | null>;
  state: WritableSignal<string | null>;
  missing: WritableSignal<string | null>;
  rule: WritableSignal<string | null>;
}

/** The URL-backed list state; call in an injection context. The URL is authoritative. */
export function urlState(): UrlState {
  return {
    q: linkedQueryParam('q'),
    sort: linkedQueryParam('sort'),
    view: linkedQueryParam('view'),
    item: linkedQueryParam('item'),
    genre: linkedQueryParam('genre'),
    artist: linkedQueryParam('artist'),
    state: linkedQueryParam('state'),
    missing: linkedQueryParam('missing'),
    rule: linkedQueryParam('rule'),
  };
}
