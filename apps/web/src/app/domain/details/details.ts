import { InjectionToken } from '@angular/core';
import { Observable } from 'rxjs';
import { MISSING } from '../../core/format';
import type { Capability, MediaItem, MediaTarget } from '../media/media';

/** Anything the details panel can show. */
export type ItemTarget =
  | MediaTarget
  | { kind: 'album'; id: string }
  | { kind: 'artist'; name: string }
  | { kind: 'playlist'; id: string }
  | { kind: 'facet'; field: string; value: string };

export interface Fact {
  key: string;
  label: string;
  value: string;
  missing?: boolean;
}

/** A fact, with a missing or blank value shown as missing. */
export function fact(key: string, label: string, value: unknown): Fact {
  const text = String(value ?? '');
  return { key, label, value: text.trim() ? text : MISSING };
}

/** One thing wrong with an item, with the values that show it. */
export interface Problem {
  title: string;
  tone: 'danger' | 'warning';
  groups: readonly { title?: string; facts: readonly Fact[] }[];
  /** How to fix it. */
  hint?: string;
}

/** The card naming the required tags an item lacks. */
export function missingTagsProblem(
  tags: readonly { key: string; label: string }[],
): Problem {
  return {
    title: 'Missing tags',
    tone: 'danger',
    groups: [
      {
        facts: tags.map((t) => ({
          key: t.key,
          label: t.label,
          value: 'Blank',
        })),
      },
    ],
  };
}

export type DetailsAction = 'play' | 'open' | 'edit';

export interface Details {
  title: string;
  subtitle?: string;
  /** Absent when the kind has no artwork; null shows the placeholder. */
  artworkUrl?: string | null;
  /** In display order. */
  facts: Fact[];
  /** A second list of facts under a heading, after `facts`. */
  section?: { title: string; facts: readonly Fact[] };
  check?: MediaItem['check'];
  /** Shown one card each. */
  problems?: readonly Problem[];
  actions: readonly DetailsAction[];
}

/** A page's own button on the shown item. */
export interface ItemAction {
  id: string;
  label: string;
  capability(target: ItemTarget): Capability;
  run(target: ItemTarget): void;
}

export interface DetailsSource {
  load(target: ItemTarget): Observable<Details>;
}

/** One source per target kind. */
export const DETAILS_SOURCES = new InjectionToken<
  Readonly<Record<string, DetailsSource>>
>('DETAILS_SOURCES');
