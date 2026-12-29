import { Injectable } from '@angular/core';
import {
  applePushPlaylist,
  ExportOut,
  PlanOut,
  PlaylistApplyOut,
  PlaylistDetailOut,
  PlaylistOut,
  playlistsAddTracks,
  playlistsCreate,
  playlistsDelete,
  playlistsExport,
  playlistsGet,
  playlistsList,
  playlistsPatch,
  playlistsRemoveTracks,
  PushOut,
} from '../../api/client';
import { REFILL_PAGE_SIZE } from '../../core/cursor-source';
import { Plan } from '../media/media';
import { toPlan } from '../media/plan';

/** A new playlist: stored ids when static, a query when smart. */
export interface PlaylistDraft {
  name: string;
  kind: 'static' | 'smart';
  ids?: number[];
  query?: string;
}

/** A new name, membership or query. */
export interface PlaylistChanges {
  name?: string;
  ids?: number[];
  query?: string;
}

/** The playlist routes; a write without a token is a dry run. */
@Injectable({ providedIn: 'root' })
export class PlaylistsApi {
  /** Every playlist, by name. */
  async list(): Promise<PlaylistOut[]> {
    const items: PlaylistOut[] = [];
    let pageToken: string | undefined;
    do {
      const { data } = await playlistsList({
        query: { pageSize: REFILL_PAGE_SIZE, pageToken },
        throwOnError: true,
      });
      items.push(...data.items);
      pageToken = data.nextPageToken ?? undefined;
    } while (pageToken !== undefined);
    return items;
  }

  async get(id: string): Promise<PlaylistDetailOut> {
    const { data } = await playlistsGet({
      path: { playlist_id: id },
      throwOnError: true,
    });
    return data;
  }

  create(draft: PlaylistDraft): Promise<Plan>;
  create(draft: PlaylistDraft, token: string): Promise<PlaylistApplyOut>;
  async create(
    { kind, ...draft }: PlaylistDraft,
    token?: string,
  ): Promise<Plan | PlaylistApplyOut> {
    const { data } = await playlistsCreate({
      // `static` is the API's default, so it is not sent.
      body: {
        ...draft,
        ...(kind === 'smart' && { kind }),
        ...this.mode(token),
      },
      throwOnError: true,
    });
    return this.answer(data, token);
  }

  patch(id: string, changes: PlaylistChanges): Promise<Plan>;
  patch(
    id: string,
    changes: PlaylistChanges,
    token: string,
  ): Promise<PlaylistApplyOut>;
  async patch(
    id: string,
    changes: PlaylistChanges,
    token?: string,
  ): Promise<Plan | PlaylistApplyOut> {
    const { data } = await playlistsPatch({
      path: { playlist_id: id },
      body: { ...changes, ...this.mode(token) },
      throwOnError: true,
    });
    return this.answer(data, token);
  }

  addTracks(id: string, ids: number[]): Promise<Plan>;
  addTracks(
    id: string,
    ids: number[],
    token: string,
  ): Promise<PlaylistApplyOut>;
  async addTracks(
    id: string,
    ids: number[],
    token?: string,
  ): Promise<Plan | PlaylistApplyOut> {
    const { data } = await playlistsAddTracks({
      path: { playlist_id: id },
      body: { ids, ...this.mode(token) },
      throwOnError: true,
    });
    return this.answer(data, token);
  }

  removeTracks(id: string, ids: number[]): Promise<Plan>;
  removeTracks(
    id: string,
    ids: number[],
    token: string,
  ): Promise<PlaylistApplyOut>;
  async removeTracks(
    id: string,
    ids: number[],
    token?: string,
  ): Promise<Plan | PlaylistApplyOut> {
    const { data } = await playlistsRemoveTracks({
      path: { playlist_id: id },
      body: { ids, ...this.mode(token) },
      throwOnError: true,
    });
    return this.answer(data, token);
  }

  remove(id: string): Promise<Plan>;
  remove(id: string, token: string): Promise<PlaylistApplyOut>;
  async remove(id: string, token?: string): Promise<Plan | PlaylistApplyOut> {
    const { data } = await playlistsDelete({
      path: { playlist_id: id },
      query: this.mode(token),
      throwOnError: true,
    });
    return this.answer(data, token);
  }

  export(id: string): Promise<Plan>;
  export(id: string, token: string): Promise<ExportOut>;
  async export(id: string, token?: string): Promise<Plan | ExportOut> {
    const { data } = await playlistsExport({
      path: { playlist_id: id },
      body: this.mode(token),
      throwOnError: true,
    });
    return token === undefined ? toPlan(data as PlanOut) : (data as ExportOut);
  }

  /** Sends the playlist to Music.app. */
  push(id: string): Promise<Plan>;
  push(id: string, token: string): Promise<PushOut>;
  async push(id: string, token?: string): Promise<Plan | PushOut> {
    const { data } = await applePushPlaylist({
      body: { playlistId: id, ...this.mode(token) },
      throwOnError: true,
    });
    return token === undefined ? toPlan(data as PlanOut) : (data as PushOut);
  }

  private mode(token?: string) {
    return token === undefined
      ? { dryRun: true }
      : { dryRun: false, planToken: token };
  }

  private answer(data: unknown, token?: string): Plan | PlaylistApplyOut {
    return token === undefined
      ? toPlan(data as PlanOut)
      : (data as PlaylistApplyOut);
  }
}
