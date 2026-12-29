import { InjectionToken, Signal } from '@angular/core';
import { Observable } from 'rxjs';

/** One editable item: a library track or a staged inbox file. */
export type MediaTarget =
  { kind: 'track'; id: number } | { kind: 'inbox'; path: string };

/** What the media editor opens: one item, all the tracks of one album, an artist or a playlist. */
export type EditorTarget =
  | MediaTarget
  | { kind: 'album'; id: string }
  | { kind: 'artist'; name: string }
  | { kind: 'playlist'; id: string };

export type MediaOp =
  'tags' | 'clean' | 'artwork' | 'trim' | 'replace' | 'check';

export interface Capability {
  available: boolean;
  /** Why the operation is unavailable; shown as tooltip and description. */
  reason?: string;
}

export type Capabilities = Record<MediaOp, Capability>;

export type TagValue = string | number | boolean | string[] | null;

export type TagValues = Record<string, TagValue>;

/** How the tags form renders one field; `list` fields render as chips. */
export interface FieldDescriptor {
  key: string;
  label: string;
  kind: 'text' | 'number' | 'list' | 'boolean';
  readOnly?: boolean;
  /** The group the field belongs to, as the API names it. */
  group?: string;
  /** The facet the field filters by, if any. */
  facet?: string | null;
  /** Whether changing the field moves the file. */
  affectsPath?: boolean;
}

export interface CheckIssue {
  code: string;
  message: string;
  /** The key of the field the issue is about. */
  field?: string;
  /** That field's label. */
  label?: string;
}

/** A required tag an item lacks. */
export interface MissingTag {
  key: string;
  label: string;
}

export interface MediaItem {
  target: MediaTarget;
  path: string;
  title: string;
  artist: string;
  tags: TagValues;
  /** In display order. */
  fields: FieldDescriptor[];
  check: {
    status: 'ok' | 'warning' | 'error' | 'unchecked';
    /** Set for staged inbox files only. */
    state?: 'ready' | 'needs-tags' | 'unreadable';
    issues: CheckIssue[];
  };
  artworkUrl: string | null;
  audioUrl: string | null;
  /** In seconds; null when unknown. */
  duration: number | null;
  /** The file's size; set for staged inbox files only. */
  sizeBytes?: number;
  quality: MediaQuality;
  /** Where a staged download came from, and the job that fetched it. */
  origin?: { source: string | null; jobId: string | null };
}

export interface MediaQuality {
  format: string;
  bitrateKbps: number | null;
  sampleRateHz: number | null;
}

export interface PlanItem {
  target: MediaTarget;
  before: TagValues;
  after: TagValues;
  relocation?: { from: string; to: string } | null;
}

export interface Refusal {
  target: MediaTarget;
  code: string;
  message: string;
}

/** A dry run's result (ADR-0009); `token` applies exactly this plan. */
export interface Plan {
  items: PlanItem[];
  refusals: Refusal[];
  token: string;
  /** How many targets would change, when the server counts them. */
  affected?: number;
  /** What `affected` counts, when it is not the targets' own kind. */
  noun?: string;
  /** Whether `items` lists only the first of them. */
  truncated?: boolean;
  note?: string;
  /** Present when each value is opt-in: the plan of the picked values only. */
  narrow?: (picked: PlanPick[]) => Observable<Plan>;
}

/** The opt-in values picked from one item of a plan. */
export interface PlanPick {
  target: MediaTarget;
  fields: string[];
}

export interface JobRef {
  jobId: string;
}

/** The check issue code for a file whose path disagrees with its tags. */
export const PATH_MISMATCH = 'path-mismatch';

/** The check issue code for a tag the item lacks; `field` names it. */
export const MISSING_TAG = 'missing-tag';

/** What an apply returns: an audit batch, or a job that will produce one. */
export type ApplyResult = { batchId: string } | JobRef;

export interface TrimRange {
  startMs: number;
  endMs: number;
}

export type ReplaceSource = ({ path: string } | { url: string }) & {
  force?: boolean;
};

/** New artwork from a file or a URL; null removes it. */
export type ArtworkSource = { file: File } | { url: string } | null;

export interface ArtworkAdapter<T extends EditorTarget> {
  /** Whether artwork may be fetched from a URL, and why not. */
  readonly artworkFromUrl: Signal<Capability>;
  setArtwork(target: T, source: ArtworkSource, dryRun: true): Observable<Plan>;
  setArtwork(
    target: T,
    source: ArtworkSource,
    dryRun: false,
    token: string,
  ): Observable<ApplyResult>;
}

/** Everything the editor does to one target goes through its adapter. */
export interface MediaAdapter extends ArtworkAdapter<MediaTarget> {
  load(target: MediaTarget): Observable<MediaItem>;
  capabilities(target: MediaTarget): Signal<Capabilities>;
  /** The target's check result, where `load` does not carry it. */
  check?(target: MediaTarget): Observable<MediaItem['check']>;
  /** The quality of a replacement candidate. */
  probe(target: MediaTarget, source: ReplaceSource): Observable<MediaQuality>;
  saveTags(
    target: MediaTarget,
    changes: TagValues,
    dryRun: true,
  ): Observable<Plan>;
  saveTags(
    target: MediaTarget,
    changes: TagValues,
    dryRun: false,
    token: string,
  ): Observable<ApplyResult>;
  cleanTags(target: MediaTarget, dryRun: true): Observable<Plan>;
  cleanTags(
    target: MediaTarget,
    dryRun: false,
    token: string,
  ): Observable<ApplyResult>;
  /** The tags the file's path implies, as a plan like `cleanTags`. */
  tagsFromPath(target: MediaTarget, dryRun: true): Observable<Plan>;
  tagsFromPath(
    target: MediaTarget,
    dryRun: false,
    token: string,
  ): Observable<ApplyResult>;
  trim(target: MediaTarget, range: TrimRange, dryRun: true): Observable<Plan>;
  trim(
    target: MediaTarget,
    range: TrimRange,
    dryRun: false,
    token: string,
  ): Observable<ApplyResult>;
  replace(
    target: MediaTarget,
    source: ReplaceSource,
    dryRun: true,
  ): Observable<Plan>;
  replace(
    target: MediaTarget,
    source: ReplaceSource,
    dryRun: false,
    token: string,
  ): Observable<ApplyResult>;
}

/** One adapter per target kind; a screen opens the editor with a target only. */
export const MEDIA_ADAPTERS = new InjectionToken<
  Record<MediaTarget['kind'], MediaAdapter>
>('MEDIA_ADAPTERS');
