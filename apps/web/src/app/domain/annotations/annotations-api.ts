import { Injectable } from '@angular/core';
import {
  AnnotationApplyOut,
  annotationsArtistGet,
  annotationsArtistSave,
  annotationsDelete,
  ArtistAnnotationIn,
  ArtistAnnotationOut,
  PlanOut,
} from '../../api/client';
import { ApplyResult, Plan } from '../media/media';
import { toPlan } from '../media/plan';

/** The stored fields of an artist's annotation. */
export type AnnotationValues = Omit<ArtistAnnotationIn, 'dryRun' | 'planToken'>;

export type AnnotationKind = 'artist' | 'album';

/** The annotation routes; a write without a token is a dry run. */
@Injectable({ providedIn: 'root' })
export class AnnotationsApi {
  async getArtist(name: string): Promise<ArtistAnnotationOut> {
    const res = await annotationsArtistGet({
      path: { name },
      throwOnError: true,
    });
    return res.data;
  }

  saveArtist(name: string, values: AnnotationValues): Promise<Plan>;
  saveArtist(
    name: string,
    values: AnnotationValues,
    token: string,
  ): Promise<ApplyResult>;
  async saveArtist(
    name: string,
    values: AnnotationValues,
    token?: string,
  ): Promise<Plan | ApplyResult> {
    const res = await annotationsArtistSave({
      path: { name },
      body: {
        ...values,
        ...(token === undefined
          ? { dryRun: true }
          : { dryRun: false, planToken: token }),
      },
      throwOnError: true,
    });
    return this.answer(res.data, token);
  }

  remove(kind: AnnotationKind, key: string): Promise<Plan>;
  remove(
    kind: AnnotationKind,
    key: string,
    token: string,
  ): Promise<ApplyResult>;
  async remove(
    kind: AnnotationKind,
    key: string,
    token?: string,
  ): Promise<Plan | ApplyResult> {
    const res = await annotationsDelete({
      path: { kind, key },
      query:
        token === undefined
          ? { dryRun: true }
          : { dryRun: false, planToken: token },
      throwOnError: true,
    });
    return this.answer(res.data, token);
  }

  private answer(data: unknown, token?: string): Plan | ApplyResult {
    return token === undefined
      ? toPlan(data as PlanOut)
      : { batchId: (data as AnnotationApplyOut).batchId };
  }
}
