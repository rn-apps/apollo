import { Injectable } from '@angular/core';
import {
  AlbumAnnotationIn,
  AlbumAnnotationOut,
  annotationsAlbumGet,
  annotationsAlbumSave,
  AnnotationApplyOut,
  annotationsArtistGet,
  annotationsArtistSave,
  annotationsDelete,
  annotationsRelink,
  ArtistAnnotationIn,
  ArtistAnnotationOut,
  PlanOut,
  RelinkIn,
} from '../../api/client';
import { ApplyResult, Plan } from '../media/media';
import { toPlan } from '../media/plan';

/** The stored fields of an artist's annotation. */
export type AnnotationValues = Omit<ArtistAnnotationIn, 'dryRun' | 'planToken'>;

/** The stored fields of an album's annotation, with the names that label it. */
export type AlbumAnnotationValues = Omit<
  AlbumAnnotationIn,
  'dryRun' | 'planToken'
>;

export type AnnotationKind = 'artist' | 'album';

/** Which orphan moves onto which current name. */
export type RelinkValues = Omit<RelinkIn, 'dryRun' | 'planToken'>;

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

  async getAlbum(key: string): Promise<AlbumAnnotationOut> {
    const res = await annotationsAlbumGet({
      path: { key },
      throwOnError: true,
    });
    return res.data;
  }

  saveAlbum(key: string, values: AlbumAnnotationValues): Promise<Plan>;
  saveAlbum(
    key: string,
    values: AlbumAnnotationValues,
    token: string,
  ): Promise<ApplyResult>;
  async saveAlbum(
    key: string,
    values: AlbumAnnotationValues,
    token?: string,
  ): Promise<Plan | ApplyResult> {
    const res = await annotationsAlbumSave({
      path: { key },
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

  relink(values: RelinkValues): Promise<Plan>;
  relink(values: RelinkValues, token: string): Promise<ApplyResult>;
  async relink(
    values: RelinkValues,
    token?: string,
  ): Promise<Plan | ApplyResult> {
    const res = await annotationsRelink({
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
