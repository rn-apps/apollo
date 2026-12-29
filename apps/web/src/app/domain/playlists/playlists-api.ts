import { Injectable } from '@angular/core';
import {
  PlanOut,
  PlaylistApplyOut,
  PlaylistDetailOut,
  PlaylistOut,
  playlistsAddTracks,
  playlistsCreate,
  playlistsDelete,
  playlistsGet,
  playlistsList,
  playlistsPatch,
  playlistsRemoveTracks,
} from '../../api/client';
import { REFILL_PAGE_SIZE } from '../../core/cursor-source';
import { Plan } from '../media/media';
import { toPlan } from '../media/plan';

/** A new name, new ordered membership or both. */
export interface PlaylistChanges {
  name?: string;
  ids?: number[];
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

  create(name: string, ids: number[]): Promise<Plan>;
  create(name: string, ids: number[], token: string): Promise<PlaylistApplyOut>;
  async create(
    name: string,
    ids: number[],
    token?: string,
  ): Promise<Plan | PlaylistApplyOut> {
    const { data } = await playlistsCreate({
      body: { name, ids, ...this.mode(token) },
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
