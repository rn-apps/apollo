import { inject, Injectable } from '@angular/core';
import {
  forkJoin,
  from,
  map,
  mergeMap,
  Observable,
  of,
  switchMap,
  toArray,
} from 'rxjs';
import {
  AcceptItemIn,
  JobSubmitted,
  PlanOut,
  ProposalOut,
  proposalsAccept,
  proposalsCreate,
  TrackCheckOut,
  tracksCheck,
} from '../../api/client';
import { ApplyResult, Plan, PlanPick, Refusal } from './media';
import { toPlan } from './plan';
import { decodeTarget, encodeTarget } from './target-codec';

const NOTE =
  'Takes each value from the folder and file names and writes it into the tag, ' +
  'the opposite of Relocate, which moves the file to match its tags. Relocate ' +
  'is usually right; use this only when the folder is right and the tag is wrong.';

/** The proposed values the track's check disputes or lacks. */
function disputed(
  item: ProposalOut,
  check: TrackCheckOut,
): AcceptItemIn['changes'] {
  const open = new Set<string>([
    ...Object.keys(check.inconsistent),
    ...check.missing,
  ]);
  return Object.fromEntries(
    item.fields
      .filter((f) => open.has(f.field))
      .map((f) => [f.field, f.proposed]),
  );
}

/** Writes the values a track's path implies into its tags, as a bulk edit job. */
@Injectable({ providedIn: 'root' })
export class TagsFromPath {
  /** What each dry run sent, by its token. */
  private readonly sent = new Map<string, AcceptItemIn[]>();

  preview(ids: number[]): Observable<Plan> {
    const proposals = from(
      proposalsCreate({
        body: { targets: ids.map((id) => `track:${id}`), sources: ['path'] },
        throwOnError: true,
      }),
    );
    const checks = from(ids).pipe(
      mergeMap(
        (id) =>
          from(
            tracksCheck({ path: { track_id: id }, throwOnError: true }),
          ).pipe(map((res) => [`track:${id}`, res.data] as const)),
        4,
      ),
      toArray(),
      map((entries) => new Map<string, TrackCheckOut>(entries)),
    );
    return forkJoin([proposals, checks]).pipe(
      switchMap(([{ data }, checked]) => {
        const refusals: Refusal[] = [];
        const changes: AcceptItemIn[] = [];
        for (const item of data.items) {
          if (item.error) {
            refusals.push({
              target: decodeTarget(item.target)!,
              code: 'no-path-value',
              message: item.error,
            });
            continue;
          }
          const values = disputed(item, checked.get(item.target)!);
          if (Object.keys(values).length > 0) {
            changes.push({ target: item.target, changes: values });
          }
        }
        return this.plan(changes, refusals).pipe(
          map((plan) => ({
            ...plan,
            note: NOTE,
            narrow: (picked: PlanPick[]) =>
              this.plan(pick(changes, picked), []),
          })),
        );
      }),
    );
  }

  apply(token: string): Observable<ApplyResult> {
    return from(
      proposalsAccept({
        body: {
          items: this.sent.get(token) ?? [],
          dryRun: false,
          planToken: token,
        },
        throwOnError: true,
      }),
    ).pipe(map((res) => ({ jobId: (res.data as JobSubmitted).jobId })));
  }

  /** The dry run of `changes`, with the refusals the proposals already had. */
  private plan(changes: AcceptItemIn[], refusals: Refusal[]): Observable<Plan> {
    if (changes.length === 0) return of({ items: [], refusals, token: '' });
    return from(
      proposalsAccept({
        body: { items: changes, dryRun: true },
        throwOnError: true,
      }),
    ).pipe(
      map((res) => {
        const plan = toPlan(res.data as PlanOut);
        this.sent.set(plan.token, changes);
        return { ...plan, refusals: [...plan.refusals, ...refusals] };
      }),
    );
  }
}

/** The changes of the picked values only. */
function pick(changes: AcceptItemIn[], picked: PlanPick[]): AcceptItemIn[] {
  return picked.map(({ target, fields }) => {
    const id = encodeTarget(target);
    const all = changes.find((c) => c.target === id)!.changes;
    return {
      target: id,
      changes: Object.fromEntries(fields.map((f) => [f, all[f]])),
    };
  });
}
