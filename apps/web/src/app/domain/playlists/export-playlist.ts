import { inject, Injectable } from '@angular/core';
import { injectInvalidation, problemMessage } from '@rn-forge/ng/core';
import { RnfToasts } from '@rn-forge/ng-tailwind';
import type { ApolloKey } from '../../core/live/invalidation-keys';
import { DryRunFlow } from '../dry-run/dry-run-flow';
import { PlaylistsApi } from './playlists-api';

/** Writes a playlist as an M3U8 file and says where. */
@Injectable({ providedIn: 'root' })
export class ExportPlaylist {
  private readonly api = inject(PlaylistsApi);
  private readonly flow = inject(DryRunFlow);
  private readonly toasts = inject(RnfToasts);
  private readonly invalidation = injectInvalidation<ApolloKey>();

  async run(id: string): Promise<void> {
    try {
      let path = '';
      const result = await this.flow.run({
        title: 'Export M3U8',
        preview: () => this.api.export(id),
        apply: async (token) => {
          const applied = await this.api.export(id, token);
          path = applied.path;
          return applied;
        },
      });
      if (result === null) return;
      this.invalidation.invalidate('playlists', 'audit');
      this.toasts.show({ message: `Exported ${path}`, tone: 'success' });
    } catch (error) {
      this.toasts.show({ message: problemMessage(error), tone: 'danger' });
    }
  }
}
