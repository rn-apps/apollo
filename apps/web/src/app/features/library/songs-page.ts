import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { Player } from '../../domain/player/player';
import { trackPlayerItem } from '../../domain/player/track-item';
import {
  Workspace,
  WorkspaceAction,
  WorkspaceEmptyLink,
} from '../../domain/workspace/workspace';
import { PageHero } from '../../shell/page-hero';
import { tracksSource } from './tracks-source';

/** The Songs page: the library's tracks in the workspace grid, read-only. */
@Component({
  selector: 'app-songs-page',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'flex h-full min-h-0 flex-col' },
  imports: [PageHero, Workspace],
  template: `
    <app-page-hero title="Songs">
      <span heroMeta>Every indexed track</span>
    </app-page-hero>
    <app-workspace
      class="min-h-0 flex-1 px-4 py-4 md:px-8 md:py-5"
      [source]="source"
      columns="library"
      emptyText="No tracks yet"
      [emptyLink]="emptyLink"
      [bulkActions]="bulkActions" />
  `,
})
export class SongsPage {
  private readonly player = inject(Player);
  protected readonly source = tracksSource;
  protected readonly bulkActions: readonly WorkspaceAction[] = [
    {
      id: 'play',
      label: (count) => `Play ${count}`,
      capability: () => ({ available: true }),
      run: (_targets, rows) => this.player.play(rows.map(trackPlayerItem)),
    },
  ];
  protected readonly emptyLink: WorkspaceEmptyLink = {
    label: 'Scan the library on Jobs',
    href: '/jobs',
  };
}
